/**
 * The Store and Chain of a Receipt (research R3). The Chain is found by name
 * within the Country the currency gives; the Store by `pg_trgm` similarity
 * of name and address among that Chain's Stores. Above 0.6 it is picked for
 * the Shopper; below, the Shopper picks a Store or adds one before confirm.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, eq, sql } from "drizzle-orm";

import { receiptKeys } from "#/lib/query-keys";
import { chain, country, receipt, store } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";
import { ownedReceipt, topicOf } from "./common.server";

export const STORE_MATCH = 0.6;
const CANDIDATES = 5;

export interface StoreCandidate {
	id: string;
	name: string;
	address: string | null;
	city: string;
	similarity: number;
}

/** The Country whose currency the Receipt shows, such as GBP to GB. */
export async function countryOfCurrency(
	db: Db | Tx,
	currency: string | null,
): Promise<{ code: string; timeZone: string } | null> {
	if (!currency) return null;
	const [row] = await db
		.select({ code: country.code, timeZone: country.timeZone })
		.from(country)
		.where(eq(country.currency, currency.trim().toUpperCase()));
	return row ?? null;
}

/** The Chain a read name means, within one Country when it is known. */
export async function findChain(
	db: Db | Tx,
	name: string | null,
	countryCode: string | null,
): Promise<{ id: string; countryCode: string } | null> {
	const wanted = name?.trim().toLowerCase();
	if (!wanted) return null;
	const rows = await db
		.select({
			id: chain.id,
			countryCode: chain.countryCode,
			score: sql<number>`greatest(
				similarity(lower(${chain.name}), ${wanted}),
				case when ${wanted} like '%' || lower(${chain.name}) || '%' then 1 else 0 end,
				case when lower(${chain.slug}) = ${wanted} then 1 else 0 end
			)`.as("score"),
		})
		.from(chain)
		.where(countryCode ? eq(chain.countryCode, countryCode) : undefined)
		.orderBy(sql`score desc`)
		.limit(2);
	const [best, next] = rows;
	if (!best || Number(best.score) < 0.4) return null;
	// The same name in two Countries and no currency to tell them apart.
	if (!countryCode && next && Number(next.score) === Number(best.score))
		return null;
	return { id: best.id, countryCode: best.countryCode };
}

/** The Chain's Stores closest to the read name and address. */
export async function storeCandidates(
	db: Db | Tx,
	chainId: string,
	read: { name: string | null; address: string | null },
	limit = CANDIDATES,
): Promise<StoreCandidate[]> {
	const text = [read.name, read.address].filter(Boolean).join(" ").trim();
	const score = text
		? sql<number>`similarity(${store.name} || ' ' || coalesce(${store.address}, ''), ${text})`
		: sql<number>`0`;
	const rows = await db
		.select({
			id: store.id,
			name: store.name,
			address: store.address,
			city: store.city,
			similarity: score.as("similarity"),
		})
		.from(store)
		.where(eq(store.chainId, chainId))
		.orderBy(sql`similarity desc`, store.name)
		.limit(limit);
	return rows.map((r) => ({ ...r, similarity: Number(r.similarity) }));
}

/** The Store to pick for the Shopper, or null when none is close enough. */
export function preselect(
	candidates: readonly StoreCandidate[],
): string | null {
	const [best] = candidates;
	return best && best.similarity > STORE_MATCH ? best.id : null;
}

const DEFAULT_CITY: Record<string, string> = { GB: "London", BG: "Sofia" };

export type StoreChoice =
	| { storeId: string }
	| {
			newStore: {
				chainId: string;
				name: string;
				address: string | null;
				city?: string | undefined;
			};
	  };

/**
 * Sets the Receipt's Store, or adds a Store the Shopper typed in (with
 * `added_by_sub`: UK Stores come from Shoppers). Not after confirm, since
 * the Store decides the Country and the Prices.
 */
export async function setReceiptStore(
	db: Db,
	ownerSub: string,
	receiptId: string,
	choice: StoreChoice,
): Promise<void> {
	await db.transaction(async (tx) => {
		const owned = await ownedReceipt(tx, ownerSub, receiptId, {
			forUpdate: true,
		});
		if (owned.status !== "read" && owned.status !== "unreadable")
			throw new ApiError(
				409,
				"receipt_locked",
				`the Store of a ${owned.status} Receipt cannot change`,
			);
		let picked: { id: string; chainId: string };
		if ("storeId" in choice) {
			const [row] = await tx
				.select({ id: store.id, chainId: store.chainId })
				.from(store)
				.where(eq(store.id, choice.storeId));
			if (!row) throw new ApiError(404, "not_found", "no such Store");
			picked = row;
		} else {
			const [owner] = await tx
				.select({ id: chain.id, countryCode: chain.countryCode })
				.from(chain)
				.where(eq(chain.id, choice.newStore.chainId));
			if (!owner) throw new ApiError(404, "not_found", "no such Chain");
			const [row] = await tx
				.insert(store)
				.values({
					chainId: owner.id,
					name: choice.newStore.name.trim(),
					address: choice.newStore.address?.trim() || null,
					city:
						choice.newStore.city?.trim() ||
						DEFAULT_CITY[owner.countryCode] ||
						owner.countryCode,
					addedBySub: ownerSub,
				})
				.returning({ id: store.id, chainId: store.chainId });
			if (!row) throw new Error("store insert returned no row");
			picked = row;
		}
		await tx
			.update(receipt)
			.set({ storeId: picked.id, chainId: picked.chainId })
			.where(and(eq(receipt.id, receiptId), eq(receipt.ownerSub, ownerSub)));
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [receiptKeys.all],
			source: null,
		});
	});
}

export interface ChainOption {
	id: string;
	name: string;
	countryCode: string;
}

/** Every Chain, by Country then name, for the "add Store" form. */
export async function listChains(db: Db | Tx): Promise<ChainOption[]> {
	return db
		.select({ id: chain.id, name: chain.name, countryCode: chain.countryCode })
		.from(chain)
		.orderBy(chain.countryCode, chain.name);
}
