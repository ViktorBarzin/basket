/**
 * The `receipt.match` job (research R7, contracts/claude-calls.md
 * "receipt.match"): one `haiku` call per Receipt picks, for each item line,
 * one of up to 8 candidate Products of the Receipt's Chain or none, and a
 * Product type for every line (match.line-to-product, match.line-to-type).
 * Candidates are Products with a Price at that Store, or for the whole
 * Chain, within 7 days of the Receipt date at the line's unit amount, then
 * the closest names by `pg_trgm`. A line the Shopper matched is never
 * overwritten (match.shopper-corrects).
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { receiptKeys, typeKeys } from "#/lib/query-keys";
import type { ClaudeClient } from "../claude/client.server";
import {
	chain,
	country,
	price,
	product,
	productType,
	type Receipt,
	type ReceiptLine,
	receipt,
	receiptLine,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";
import { insertNewType, newType } from "../types/assign.server";
import { topicOf } from "./common.server";

export const MATCH_MODEL = "haiku" as const;
export const MAX_CANDIDATES = 8;
const WINDOW_DAYS = 7;

export class MatchError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "MatchError";
	}
}

export const matchAnswer = z.object({
	lines: z.array(
		z.object({
			index: z.number().int().min(0),
			product_id: z.string().nullable().default(null),
			type_id: z.string().nullable().default(null),
			new_type: newType.nullable().default(null),
		}),
	),
});
export type MatchAnswer = z.infer<typeof matchAnswer>;

export const MATCH_SYSTEM = `You match the lines of one shop receipt to Products and Product types.
The user message is JSON: the Chain, Country and date, the list of Product types (id, name), and the receipt's item lines, each with its index, its printed name, its unit amount and up to 8 candidate Products of that Chain (id, name, amount when one is known).
Answer one JSON object and nothing else:
{"lines":[{"index":0,"product_id":"... or null","type_id":"... or null","new_type":null}]}
Rules:
- Answer every line once, with its own index.
- product_id is the id of the candidate that is the same item, or null when none is. Only use ids from that line's candidates.
- type_id is the id of the Product type the line is, from the list. It is required when product_id is null.
- When no type fits, set type_id to null and new_type to {"name_en","name_bg","unit":"g|ml|piece","band_min","band_max","search_terms_en":[],"search_terms_bg":[]}: a kind of item at a set size that any brand can fill.
- Receipt names are short and abbreviated; match on meaning, size and amount.`;

export interface Candidate {
	id: string;
	name: string;
	productTypeId: string | null;
	/** A Price at the line's unit amount within 7 days. */
	amountMatch: boolean;
}

/** The line's unit amount in minor units, or null for a line sold by weight. */
export function unitAmount(
	line: Pick<ReceiptLine, "amountMinor" | "quantity" | "quantityUnit">,
): number | null {
	if (line.quantityUnit === "kg" || line.quantity <= 0) return null;
	return Math.round(line.amountMinor / line.quantity);
}

/** Up to 8 candidate Products of the Chain for one line (research R7). */
export async function lineCandidates(
	db: Db | Tx,
	opts: {
		chainId: string;
		storeId: string | null;
		day: string | null;
		line: Pick<
			ReceiptLine,
			"name" | "amountMinor" | "quantity" | "quantityUnit"
		>;
		limit?: number;
	},
): Promise<Candidate[]> {
	const limit = opts.limit ?? MAX_CANDIDATES;
	const unit = unitAmount(opts.line);
	const out = new Map<string, Candidate>();
	if (unit !== null && unit > 0 && opts.day) {
		const exact = await db
			.selectDistinct({
				id: product.id,
				name: product.name,
				productTypeId: product.productTypeId,
			})
			.from(price)
			.innerJoin(product, eq(product.id, price.productId))
			.where(
				and(
					eq(product.chainId, opts.chainId),
					sql`${product.supersededBy} is null`,
					eq(price.amountMinor, unit),
					opts.storeId
						? sql`(${price.storeId} = ${opts.storeId} or ${price.storeId} is null)`
						: sql`${price.storeId} is null`,
					sql`${price.seenFrom} <= ${opts.day}::date + ${WINDOW_DAYS}`,
					sql`(${price.seenTo} is null or ${price.seenTo} >= ${opts.day}::date - ${WINDOW_DAYS})`,
				),
			)
			.limit(limit);
		for (const row of exact) out.set(row.id, { ...row, amountMatch: true });
	}
	if (out.size < limit) {
		const close = await db
			.select({
				id: product.id,
				name: product.name,
				productTypeId: product.productTypeId,
			})
			.from(product)
			.where(
				and(
					eq(product.chainId, opts.chainId),
					sql`${product.supersededBy} is null`,
				),
			)
			.orderBy(
				sql`similarity(lower(${product.name}), lower(${opts.line.name})) desc`,
				asc(product.name),
			)
			.limit(limit);
		for (const row of close)
			if (!out.has(row.id) && out.size < limit)
				out.set(row.id, { ...row, amountMatch: false });
	}
	return [...out.values()];
}

/** The Receipt's purchase day in its Country, as read. */
export async function receiptDay(
	db: Db | Tx,
	r: Pick<Receipt, "purchasedAt" | "chainId">,
): Promise<string | null> {
	if (!r.purchasedAt || !r.chainId) return null;
	const [row] = await db
		.select({
			day: sql<string>`to_char(${r.purchasedAt.toISOString()}::timestamptz at time zone ${country.timeZone}, 'YYYY-MM-DD')`,
		})
		.from(chain)
		.innerJoin(country, eq(country.code, chain.countryCode))
		.where(eq(chain.id, r.chainId));
	return row?.day ?? null;
}

/** Matches the item lines of one Receipt that is not confirmed yet. */
export async function matchReceipt(
	deps: { db: Db; claude: ClaudeClient },
	receiptId: string,
): Promise<{ matched: number; newTypes: number }> {
	const { db } = deps;
	const [r] = await db.select().from(receipt).where(eq(receipt.id, receiptId));
	if (!r || (r.status !== "read" && r.status !== "unreadable"))
		return { matched: 0, newTypes: 0 };
	const items = await db
		.select()
		.from(receiptLine)
		.where(
			and(eq(receiptLine.receiptId, receiptId), eq(receiptLine.kind, "item")),
		)
		.orderBy(asc(receiptLine.position));
	const open = items.filter((l) => l.matchSource !== "shopper");
	if (open.length === 0) return { matched: 0, newTypes: 0 };

	const [owner] = r.chainId
		? await db.select().from(chain).where(eq(chain.id, r.chainId))
		: [];
	const language = owner?.countryCode === "BG" ? "bg" : "en";
	const day = await receiptDay(db, r);
	const types = await db
		.select({
			id: productType.id,
			nameEn: productType.nameEn,
			nameBg: productType.nameBg,
		})
		.from(productType)
		.orderBy(asc(productType.slug));
	const typeIds = new Set(types.map((t) => t.id));
	const candidates = new Map<number, Candidate[]>();
	for (const [index, line] of open.entries())
		candidates.set(
			index,
			owner
				? await lineCandidates(db, {
						chainId: owner.id,
						storeId: r.storeId,
						day,
						line,
					})
				: [],
		);

	const answer = await deps.claude.completeJson({
		model: MATCH_MODEL,
		system: MATCH_SYSTEM,
		user: JSON.stringify({
			chain: owner?.name ?? null,
			country: owner?.countryCode ?? null,
			date: day,
			types: types.map((t) => ({
				id: t.id,
				name: language === "bg" ? t.nameBg : t.nameEn,
			})),
			lines: open.map((line, index) => ({
				index,
				name: line.name,
				unit_amount:
					unitAmount(line) === null ? null : (unitAmount(line) ?? 0) / 100,
				candidates: (candidates.get(index) ?? []).map((c) => ({
					id: c.id,
					name: c.name,
				})),
			})),
		}),
		schema: matchAnswer,
	});

	for (const a of answer.lines) {
		const sent = candidates.get(a.index);
		if (sent === undefined)
			throw new MatchError(`answer names unknown line ${a.index}`);
		if (a.product_id !== null && !sent.some((c) => c.id === a.product_id))
			throw new MatchError(`answer names unknown Product ${a.product_id}`);
		if (a.type_id !== null && !typeIds.has(a.type_id))
			throw new MatchError(`answer names unknown Product type ${a.type_id}`);
		if (a.product_id === null && a.type_id === null && a.new_type === null)
			throw new MatchError(`line ${a.index} has no Product and no type`);
	}

	return db.transaction(async (tx) => {
		const made = new Map<string, string>();
		let matched = 0;
		for (const a of answer.lines) {
			const line = open[a.index];
			if (!line) continue;
			const picked = (candidates.get(a.index) ?? []).find(
				(c) => c.id === a.product_id,
			);
			let typeId = a.type_id;
			if (typeId === null && a.new_type) {
				const key = a.new_type.name_en.toLowerCase();
				typeId = made.get(key) ?? (await insertNewType(tx, a.new_type));
				made.set(key, typeId);
			}
			const written = await tx
				.update(receiptLine)
				.set({
					productId: picked?.id ?? null,
					// A matched line takes its Product's type; keep the answer's only when the Product has none.
					productTypeId: picked?.productTypeId ? null : typeId,
					matchSource: "claude",
				})
				.where(
					and(
						eq(receiptLine.id, line.id),
						sql`${receiptLine.matchSource} <> 'shopper'`,
					),
				)
				.returning({ id: receiptLine.id });
			matched += written.length;
		}
		await realtime.publishInTx(tx, topicOf(r.ownerSub), {
			type: "invalidate",
			keys: [receiptKeys.all],
			source: null,
		});
		if (made.size > 0)
			await realtime.publishInTx(tx, null, {
				type: "invalidate",
				keys: [typeKeys.all],
				source: null,
			});
		return { matched, newTypes: made.size };
	});
}

/** Candidates for every item line of a Receipt, for the review page. */
export async function candidatesByLine(
	db: Db,
	r: Pick<Receipt, "chainId" | "storeId" | "purchasedAt">,
	lines: readonly ReceiptLine[],
): Promise<Record<string, Candidate[]>> {
	const out: Record<string, Candidate[]> = {};
	if (!r.chainId) return out;
	const day = await receiptDay(db, r);
	for (const line of lines)
		if (line.kind === "item")
			out[line.id] = await lineCandidates(db, {
				chainId: r.chainId,
				storeId: r.storeId,
				day,
				line,
			});
	return out;
}
