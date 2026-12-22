/**
 * The `types.assign` job (contracts/claude-calls.md "types.assign", research
 * R9): each new Product gets one Product type, a brand and a size, from one
 * Claude call per batch of at most 100 Products of one Chain
 * (type.assigned-once). Claude may add a type (type.new-type-allowed). A
 * gov-file Product keeps its category's type, whatever Claude answers. A
 * Product whose type came from a Shopper is never sent and never written
 * (type.correction-sticks).
 *
 * One bad answer never blocks a Chain: what a batch answers well is
 * written, the Products it misses are asked again, and an answer
 * that breaks the schema splits the batch in halves until the bad Product
 * is alone. A Product that still gets no good answer is given up: marked
 * assigned with the type it had (its fixed type, or none), so the next
 * batch moves on; a Shopper can still move it (type.shopper-corrects).
 */
import { getLogger } from "@viktorbarzin/log";
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { z } from "zod";

import { priceKeys, typeKeys } from "#/lib/query-keys";
import { ClaudeAnswerError, type ClaudeClient } from "../claude/client.server";
import { chain, product, productType } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";

const log = getLogger("basket.types");

export const ASSIGN_BATCH = 100;

/** Claude calls one batch may take while it narrows down bad answers. */
export const CALLS_PER_BATCH = 16;

const unit = z.enum(["g", "ml", "piece"]);

export const newType = z.object({
	name_en: z.string().min(1),
	name_bg: z.string().min(1),
	unit,
	band_min: z.number().positive(),
	band_max: z.number().positive(),
	search_terms_en: z.array(z.string()).default([]),
	search_terms_bg: z.array(z.string()).default([]),
});

export const assignAnswer = z.object({
	products: z.array(
		z.object({
			id: z.string(),
			type_id: z.string().nullable(),
			new_type: newType.nullable().default(null),
			brand: z.string().nullable().default(null),
			size_quantity: z.number().positive().nullable().default(null),
			size_unit: unit.nullable().default(null),
			pack_count: z.number().int().positive().nullable().default(null),
		}),
	),
});
export type AssignAnswer = z.infer<typeof assignAnswer>;

export type NewType = z.infer<typeof newType>;

/** Adds a Product type Claude (or a Shopper) proposed, with a slug of its own; returns its id. */
export async function insertNewType(
	tx: Tx,
	t: NewType,
	origin: "claude" | "shopper" = "claude",
): Promise<string> {
	const base = slugify(t.name_en);
	const taken = await tx
		.select({ slug: productType.slug })
		.from(productType)
		.where(
			sql`${productType.slug} = ${base} or ${productType.slug} like ${`${base}-%`}`,
		);
	const slug = taken.length === 0 ? base : `${base}-${taken.length + 1}`;
	const [row] = await tx
		.insert(productType)
		.values({
			slug,
			nameEn: t.name_en,
			nameBg: t.name_bg,
			unit: t.unit,
			bandMin: Math.min(t.band_min, t.band_max),
			bandMax: Math.max(t.band_min, t.band_max),
			searchTermsEn: t.search_terms_en,
			searchTermsBg: t.search_terms_bg,
			origin,
		})
		.returning({ id: productType.id });
	if (!row) throw new Error("product_type insert returned no row");
	return row.id;
}

export class AssignError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AssignError";
	}
}

const SYSTEM = `You file grocery Products under Product types.
The user message is JSON: a Chain, its Country, a language, the list of Product types (id, name, unit, size band) and up to 100 Products (id, name, fixed_type_id).
For every Product answer one object, and nothing else, as JSON:
{"products":[{"id":"...","type_id":"... or null","new_type":null,"brand":"... or null","size_quantity":2272,"size_unit":"g|ml|piece","pack_count":1}]}
Rules:
- Answer every Product exactly once, with its own id.
- type_id is the id of the Product type it is, from the list. When fixed_type_id is set, type_id must be that id.
- When no type fits, set type_id to null and new_type to {"name_en","name_bg","unit","band_min","band_max","search_terms_en","search_terms_bg"}: a kind of item at a set size that any brand can fill.
- brand is the brand as printed, normalised (for example "Tesco", "Cravendale"), or null.
- size_quantity is the size of one item in size_unit (grams, millilitres or pieces; 1 pint is 568 ml); pack_count is how many items are in the pack. Use null for size_quantity when the size cannot be read.`;

function slugify(text: string): string {
	return (
		text
			.toLowerCase()
			.normalize("NFKD")
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 60) || "type"
	);
}

interface Waiting {
	id: string;
	name: string;
	productTypeId: string | null;
	typeSource: "rule" | "claude" | "shopper" | null;
}

/** Products of the Chain still waiting for a type, brand and size. */
async function waiting(
	db: Db,
	chainId: string,
	limit: number,
): Promise<Waiting[]> {
	return db
		.select({
			id: product.id,
			name: product.name,
			productTypeId: product.productTypeId,
			typeSource: product.typeSource,
		})
		.from(product)
		.where(
			and(
				eq(product.chainId, chainId),
				isNull(product.typeAssignedAt),
				isNull(product.supersededBy),
				or(isNull(product.typeSource), ne(product.typeSource, "shopper")),
			),
		)
		.orderBy(asc(product.createdAt), asc(product.id))
		.limit(limit);
}

const notShopper = or(
	isNull(product.typeSource),
	ne(product.typeSource, "shopper"),
);

type Answered = AssignAnswer["products"][number];

function halves<T>(items: readonly T[]): T[][] {
	const mid = Math.ceil(items.length / 2);
	return [items.slice(0, mid), items.slice(mid)];
}

/**
 * Assigns up to `maxBatches` batches of the Chain's waiting Products.
 * Throws on a fault of the service (unreachable, non-200, timeout), leaving
 * the batch's unanswered Products waiting, or when a batch passes
 * CALLS_PER_BATCH calls.
 */
export async function assignTypes(
	db: Db,
	claude: ClaudeClient,
	opts: {
		chainId: string;
		maxBatches?: number;
		batchSize?: number;
		signal?: AbortSignal;
	},
): Promise<{
	batches: number;
	assigned: number;
	newTypes: number;
	givenUp: number;
}> {
	const [owner] = await db
		.select()
		.from(chain)
		.where(eq(chain.id, opts.chainId));
	if (!owner) throw new AssignError(`no Chain ${opts.chainId}`);
	const batchSize = Math.min(opts.batchSize ?? ASSIGN_BATCH, ASSIGN_BATCH);
	const language = owner.countryCode === "BG" ? "bg" : "en";
	let batches = 0;
	let assigned = 0;
	let created = 0;
	let givenUp = 0;

	while (batches < (opts.maxBatches ?? 10)) {
		const batch = await waiting(db, opts.chainId, batchSize);
		if (batch.length === 0) break;
		batches += 1;
		const types = await db
			.select()
			.from(productType)
			.orderBy(asc(productType.slug));
		const typeIds = new Set(types.map((t) => t.id));
		let calls = 0;

		/** One Claude call for `products`; null when the answer breaks the schema. */
		const ask = async (products: Waiting[]): Promise<AssignAnswer | null> => {
			if (calls >= CALLS_PER_BATCH)
				throw new AssignError(
					`batch passed ${CALLS_PER_BATCH} Claude calls for Chain ${owner.slug}`,
				);
			calls += 1;
			try {
				return await claude.completeJson({
					model: "haiku",
					system: SYSTEM,
					user: JSON.stringify({
						chain: owner.name,
						country: owner.countryCode,
						language,
						types: types.map((t) => ({
							id: t.id,
							name: language === "bg" ? t.nameBg : t.nameEn,
							unit: t.unit,
							band: [Number(t.bandMin), Number(t.bandMax)],
						})),
						products: products.map((p) => ({
							id: p.id,
							name: p.name,
							fixed_type_id: p.typeSource === "rule" ? p.productTypeId : null,
						})),
					}),
					schema: assignAnswer,
					...(opts.signal ? { signal: opts.signal } : {}),
				});
			} catch (err) {
				if (err instanceof ClaudeAnswerError) {
					log.warning("types.assign answer broke the schema", {
						chain: owner.slug,
						products: products.length,
						error: err.message,
					});
					return null;
				}
				throw err;
			}
		};

		/** Writes the good answers; returns the Products left without one. */
		const write = async (
			products: Waiting[],
			answer: AssignAnswer,
		): Promise<Waiting[]> => {
			const byId = new Map(answer.products.map((a) => [a.id, a]));
			const good: [Waiting, Answered][] = [];
			const pending: Waiting[] = [];
			for (const p of products) {
				const a = byId.get(p.id);
				const fixed = p.typeSource === "rule" ? p.productTypeId : null;
				// A fixed type needs no answer about the type; any answer will do.
				if (a && fixed !== null) good.push([p, a]);
				else if (
					a &&
					(a.type_id === null ? a.new_type !== null : typeIds.has(a.type_id))
				)
					good.push([p, a]);
				else pending.push(p);
			}
			if (good.length === 0) return pending;
			await db.transaction(async (tx) => {
				const madeByName = new Map<string, string>();
				for (const [p, a] of good) {
					const fixed = p.typeSource === "rule" ? p.productTypeId : null;
					let typeId = fixed ?? a.type_id;
					if (typeId === null && a.new_type) {
						const t = a.new_type;
						const nameKey = t.name_en.toLowerCase();
						typeId = madeByName.get(nameKey) ?? null;
						if (typeId === null) {
							typeId = await insertNewType(tx, t);
							madeByName.set(nameKey, typeId);
							created += 1;
						}
					}
					// Claude read the item as another type: keep only the fixed type.
					const trusted = fixed === null || a.type_id === fixed;
					const size =
						trusted && a.size_quantity !== null && a.size_unit !== null
							? {
									sizeQuantity: a.size_quantity,
									sizeUnit: a.size_unit,
									packCount: a.pack_count ?? 1,
								}
							: {};
					const written = await tx
						.update(product)
						.set({
							productTypeId: typeId,
							typeSource: fixed !== null ? "rule" : "claude",
							typeAssignedAt: new Date(),
							...(trusted && a.brand ? { brand: a.brand } : {}),
							...size,
						})
						.where(and(eq(product.id, p.id), notShopper))
						.returning({ id: product.id });
					assigned += written.length;
				}
				await realtime.publishInTx(tx, null, {
					type: "invalidate",
					keys: [typeKeys.all, priceKeys.all],
					source: null,
				});
			});
			return pending;
		};

		/** Gives up on Products no answer fitted: they keep the type they had. */
		const giveUp = async (products: Waiting[]): Promise<void> => {
			const ids = products.map((p) => p.id);
			const marked = await db
				.update(product)
				.set({ typeAssignedAt: new Date() })
				.where(and(inArray(product.id, ids), notShopper))
				.returning({ id: product.id });
			givenUp += marked.length;
			log.warning("types.assign gave up on Products", {
				chain: owner.slug,
				product_ids: ids.join(","),
			});
		};

		// Each step asks for fewer Products than the one before, so it ends.
		const resolve = async (products: Waiting[]): Promise<void> => {
			const answer = await ask(products);
			const pending = answer ? await write(products, answer) : products;
			if (pending.length === 0) return;
			if (products.length === 1) return giveUp(pending);
			if (pending.length < products.length) return resolve(pending);
			for (const half of halves(pending)) await resolve(half);
		};

		await resolve(batch);
	}
	return { batches, assigned, newTypes: created, givenUp };
}

/**
 * The 30-minute sweep and a queued job: each Chain in turn. One Chain's
 * failure is logged and the next Chain still runs; the failures are thrown
 * together at the end, so the job shows failed.
 */
export async function assignChains(
	db: Db,
	claude: ClaudeClient,
	chainIds: readonly string[],
	signal?: AbortSignal,
): Promise<void> {
	const failures: unknown[] = [];
	for (const chainId of chainIds) {
		if (signal?.aborted) break;
		try {
			await assignTypes(db, claude, {
				chainId,
				...(signal ? { signal } : {}),
			});
		} catch (err) {
			failures.push(err);
			log.warning("types.assign failed for a Chain", {
				chain_id: chainId,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	if (failures.length > 0)
		throw new AggregateError(
			failures,
			`types.assign failed for ${failures.length} of ${chainIds.length} Chains`,
		);
}

/** Chains with Products waiting for `types.assign`. */
/**
 * A government-file Product arrives with its fixed Product type and a size
 * read from the file, so Claude would add only the brand. Mark these
 * assigned without a call: about 48,000 of them would otherwise queue some
 * 500 calls a day on the shared claude-agent-service. Their brand stays
 * empty until a Receipt or a Shopper fills it.
 */
async function settleRuleTyped(db: Db): Promise<void> {
	await db
		.update(product)
		.set({ typeAssignedAt: new Date() })
		.where(
			and(
				eq(product.typeSource, "rule"),
				isNotNull(product.productTypeId),
				isNotNull(product.sizeQuantity),
				isNull(product.typeAssignedAt),
				isNull(product.supersededBy),
			),
		);
}

export async function chainsWaiting(db: Db): Promise<string[]> {
	await settleRuleTyped(db);
	const rows = await db
		.selectDistinct({ chainId: product.chainId })
		.from(product)
		.where(
			and(
				isNull(product.typeAssignedAt),
				isNull(product.supersededBy),
				or(isNull(product.typeSource), ne(product.typeSource, "shopper")),
			),
		);
	return rows.map((r) => r.chainId);
}
