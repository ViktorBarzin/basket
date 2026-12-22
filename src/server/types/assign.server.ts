/**
 * The `types.assign` job (contracts/claude-calls.md "types.assign", research
 * R9): each new Product gets one Product type, a brand and a size, from one
 * Claude call per batch of at most 100 Products of one Chain
 * (type.assigned-once). Claude may add a type (type.new-type-allowed). A
 * gov-file Product keeps its category's type, which Claude must return
 * unchanged. A Product whose type came from a Shopper is never sent and
 * never written (type.correction-sticks).
 */
import { and, asc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { priceKeys, typeKeys } from "#/lib/query-keys";
import type { ClaudeClient } from "../claude/client.server";
import { chain, product, productType } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";

export const ASSIGN_BATCH = 100;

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

/** Adds a Product type Claude proposed, with a slug of its own; returns its id. */
export async function insertNewType(tx: Tx, t: NewType): Promise<string> {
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
			origin: "claude",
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

/** Products of the Chain still waiting for a type, brand and size. */
async function waiting(db: Db, chainId: string, limit: number) {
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

/**
 * Assigns up to `maxBatches` batches of the Chain's waiting Products.
 * A batch whose answer names an unknown id, misses a Product or changes a
 * fixed type fails as a whole and throws.
 */
export async function assignTypes(
	db: Db,
	claude: ClaudeClient,
	opts: { chainId: string; maxBatches?: number; batchSize?: number },
): Promise<{ batches: number; assigned: number; newTypes: number }> {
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

	while (batches < (opts.maxBatches ?? 10)) {
		const batch = await waiting(db, opts.chainId, batchSize);
		if (batch.length === 0) break;
		const types = await db
			.select()
			.from(productType)
			.orderBy(asc(productType.slug));
		const typeIds = new Set(types.map((t) => t.id));
		const answer = await claude.completeJson({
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
				products: batch.map((p) => ({
					id: p.id,
					name: p.name,
					fixed_type_id: p.typeSource === "rule" ? p.productTypeId : null,
				})),
			}),
			schema: assignAnswer,
		});
		batches += 1;

		const byId = new Map(answer.products.map((a) => [a.id, a]));
		const sent = new Set(batch.map((p) => p.id));
		for (const a of answer.products)
			if (!sent.has(a.id))
				throw new AssignError(`answer names unknown Product ${a.id}`);
		for (const p of batch) {
			const a = byId.get(p.id);
			if (!a) throw new AssignError(`answer misses Product ${p.id}`);
			const fixed = p.typeSource === "rule" ? p.productTypeId : null;
			if (fixed !== null && a.type_id !== fixed)
				throw new AssignError(`Product ${p.id} must keep its fixed type`);
			if (a.type_id !== null && !typeIds.has(a.type_id))
				throw new AssignError(`answer names unknown Product type ${a.type_id}`);
			if (a.type_id === null && a.new_type === null)
				throw new AssignError(
					`Product ${p.id} has neither a type nor a new type`,
				);
		}

		await db.transaction(async (tx) => {
			const madeByName = new Map<string, string>();
			for (const p of batch) {
				const a = byId.get(p.id);
				if (!a) continue;
				let typeId = a.type_id;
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
				const size =
					a.size_quantity !== null && a.size_unit !== null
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
						typeSource: p.typeSource === "rule" ? "rule" : "claude",
						typeAssignedAt: new Date(),
						...(a.brand ? { brand: a.brand } : {}),
						...size,
					})
					.where(
						and(
							eq(product.id, p.id),
							or(isNull(product.typeSource), ne(product.typeSource, "shopper")),
						),
					)
					.returning({ id: product.id });
				assigned += written.length;
			}
			await realtime.publishInTx(tx, null, {
				type: "invalidate",
				keys: [typeKeys.all, priceKeys.all],
				source: null,
			});
		});
	}
	return { batches, assigned, newTypes: created };
}

/** Chains with Products waiting for `types.assign`. */
export async function chainsWaiting(db: Db): Promise<string[]> {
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
