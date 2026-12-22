/**
 * Confirming a Receipt (research R4, R7, R9). The Store, the date and a
 * Product type for every item line are required. The Receipt takes its
 * Store's Country and a fingerprint (Chain, minute, total, number). A
 * confirmed Receipt of the same Shopper with the same fingerprint makes
 * this one `duplicate`, and its lines never become Purchases
 * (receipt.no-duplicates); the partial unique index is the final guard.
 * A confirmed Receipt writes its receipt Prices and closes the open Trip of
 * its Country when it is dated on or after the Trip date.
 */
import { createHash } from "node:crypto";
import { ApiError } from "@viktorbarzin/runtime";
import { and, eq, lte, ne, sql } from "drizzle-orm";

import { dueKeys, priceKeys, receiptKeys } from "#/lib/query-keys";
import { nextStatus } from "#/lib/receipt-status";
import {
	chain,
	country,
	product,
	type Receipt,
	receipt,
	receiptLine,
	store,
	trip,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";
import { futureDate, ownedReceipt, topicOf } from "./common.server";
import { type PriceContext, writeReceiptPrices } from "./prices.server";
import { afterToday } from "./store.server";

export type ConfirmResult =
	| { status: "confirmed" }
	| { status: "duplicate"; duplicateOf: string };

/** research R4: Chain, purchase time to the minute, total, and the number when printed. */
export function fingerprintOf(
	r: Pick<Receipt, "chainId" | "purchasedAt" | "totalMinor" | "receiptNumber">,
): string {
	const minute = r.purchasedAt ? r.purchasedAt.toISOString().slice(0, 16) : "";
	return createHash("sha256")
		.update(
			[r.chainId ?? "", minute, r.totalMinor ?? "", r.receiptNumber ?? ""].join(
				"|",
			),
		)
		.digest("hex");
}

function isUniqueViolation(err: unknown): boolean {
	for (let e: unknown = err, depth = 0; e && depth < 5; depth++) {
		if (typeof e !== "object") return false;
		const record = e as { errno?: unknown; code?: unknown };
		if (record.errno === "23505" || record.code === "23505") return true;
		e = (e as { cause?: unknown }).cause;
	}
	return false;
}

/** The Receipt's Store, Country and purchase day, for confirm and for line edits after it. */
export async function priceContext(
	db: Db | Tx,
	r: Pick<Receipt, "storeId" | "purchasedAt">,
): Promise<PriceContext | null> {
	if (!r.storeId || !r.purchasedAt) return null;
	const [row] = await db
		.select({
			storeId: store.id,
			countryCode: chain.countryCode,
			loyaltyCardName: chain.loyaltyCardName,
			timeZone: country.timeZone,
			day: sql<string>`to_char(${r.purchasedAt.toISOString()}::timestamptz at time zone ${country.timeZone}, 'YYYY-MM-DD')`,
		})
		.from(store)
		.innerJoin(chain, eq(chain.id, store.chainId))
		.innerJoin(country, eq(country.code, chain.countryCode))
		.where(eq(store.id, r.storeId));
	return row ?? null;
}

async function attempt(
	db: Db,
	ownerSub: string,
	receiptId: string,
): Promise<ConfirmResult> {
	return db.transaction(async (tx) => {
		const r = await ownedReceipt(tx, ownerSub, receiptId, { forUpdate: true });
		if (r.status === "confirmed") return { status: "confirmed" };
		if (r.status === "duplicate" && r.duplicateOf)
			return { status: "duplicate", duplicateOf: r.duplicateOf };
		if (nextStatus(r.status, "confirm") === null)
			throw new ApiError(
				409,
				"receipt_not_ready",
				`a ${r.status} Receipt cannot be confirmed`,
			);
		if (!r.storeId)
			throw new ApiError(400, "store_required", "pick or add the Store first");
		if (!r.purchasedAt)
			throw new ApiError(400, "date_required", "set the Receipt's date first");
		const ctx = await priceContext(tx, r);
		if (!ctx) throw new Error(`no Country for Store ${r.storeId}`);
		// A misread year would close today's shared Prices and the Trip.
		if (afterToday(ctx.day, ctx.timeZone)) throw futureDate();
		const lines = await tx
			.select({
				line: receiptLine,
				productTypeId: product.productTypeId,
				productChainId: product.chainId,
			})
			.from(receiptLine)
			.leftJoin(product, eq(product.id, receiptLine.productId))
			.where(eq(receiptLine.receiptId, receiptId));
		const untyped = lines.filter(
			(l) =>
				l.line.kind === "item" &&
				l.productTypeId === null &&
				l.line.productTypeId === null,
		);
		if (untyped.length > 0)
			throw new ApiError(
				400,
				"type_required",
				`${untyped.length} item line${untyped.length === 1 ? " has" : "s have"} no Product type`,
			);
		const [chainRow] = await tx
			.select({ id: chain.id })
			.from(store)
			.innerJoin(chain, eq(chain.id, store.chainId))
			.where(eq(store.id, r.storeId));
		// A receipt Price says the Store's Chain sells the Product.
		const foreign = lines.filter(
			(l) => l.productChainId !== null && l.productChainId !== chainRow?.id,
		);
		if (foreign.length > 0)
			throw new ApiError(
				400,
				"product_of_other_chain",
				`${foreign.length} line${foreign.length === 1 ? " is" : "s are"} matched to a Product of another Chain than the Store's`,
			);
		const fingerprint = fingerprintOf({ ...r, chainId: chainRow?.id ?? null });
		const [earlier] = await tx
			.select({ id: receipt.id })
			.from(receipt)
			.where(
				and(
					eq(receipt.ownerSub, ownerSub),
					eq(receipt.fingerprint, fingerprint),
					eq(receipt.status, "confirmed"),
					ne(receipt.id, receiptId),
				),
			);
		const topic = topicOf(ownerSub);
		const now = new Date();
		if (earlier) {
			await tx
				.update(receipt)
				.set({
					status: "duplicate",
					duplicateOf: earlier.id,
					fingerprint,
					countryCode: ctx.countryCode,
					confirmedAt: now,
				})
				.where(eq(receipt.id, receiptId));
			await realtime.publishInTx(tx, topic, {
				type: "invalidate",
				keys: [receiptKeys.all],
				source: null,
			});
			return { status: "duplicate", duplicateOf: earlier.id };
		}
		await tx
			.update(receipt)
			.set({
				status: "confirmed",
				fingerprint,
				countryCode: ctx.countryCode,
				chainId: chainRow?.id ?? r.chainId,
				confirmedAt: now,
			})
			.where(eq(receipt.id, receiptId));
		const all = lines.map((l) => l.line);
		const priced = await writeReceiptPrices(tx, ctx, all, all);
		await tx
			.update(trip)
			.set({ status: "done", doneAt: now })
			.where(
				and(
					eq(trip.ownerSub, ownerSub),
					eq(trip.countryCode, ctx.countryCode),
					eq(trip.status, "open"),
					lte(trip.tripDate, ctx.day),
				),
			);
		await realtime.publishInTx(tx, topic, {
			type: "invalidate",
			keys: [receiptKeys.all, dueKeys.all],
			source: null,
		});
		if (priced > 0)
			await realtime.publishInTx(tx, null, {
				type: "invalidate",
				keys: [priceKeys.all],
				source: null,
			});
		return { status: "confirmed" };
	});
}

/** Confirms the Shopper's Receipt: `confirmed`, or `duplicate` of an earlier one. */
export async function confirmReceipt(
	db: Db,
	ownerSub: string,
	receiptId: string,
): Promise<ConfirmResult> {
	try {
		return await attempt(db, ownerSub, receiptId);
	} catch (err) {
		// Another Receipt with the same fingerprint was confirmed at the same moment.
		if (isUniqueViolation(err)) return attempt(db, ownerSub, receiptId);
		throw err;
	}
}
