/**
 * What every Receipt module shares: the job names, the owner's realtime
 * topic, and reading a Receipt only for its own Shopper (shopper.own-data,
 * research R11).
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, eq } from "drizzle-orm";

import { type LineKind, type Receipt, receipt } from "../db/schema.server";
import type { Db, Tx } from "../db.server";

export const RECEIPT_READ = "receipt.read";
export const RECEIPT_MATCH = "receipt.match";
/** Where pg-boss puts a `receipt.read` job that ended without its handler. */
export const RECEIPT_READ_LOST = "receipt.read-lost";

/**
 * The realtime topic of an owner key. `ownSub` keys a dev user as
 * `dev:<name>`, while `/api/events` subscribes such a user by name.
 */
export function topicOf(ownerSub: string): string {
	return ownerSub.startsWith("dev:") ? ownerSub.slice(4) : ownerSub;
}

/**
 * A discount is a saving, so it is stored below zero whatever sign was
 * read or typed: a printed "0.30-" often comes back as 0.30
 * (receipt.discount-lines). Items and deposits keep their sign.
 */
export function signedAmount(kind: LineKind, amountMinor: number): number {
	return kind === "discount" ? -Math.abs(amountMinor) : amountMinor;
}

export function notFound(what = "Receipt"): ApiError {
	return new ApiError(404, "not_found", `no such ${what}`);
}

/** No Receipt is dated after today in its Country. */
export function futureDate(): ApiError {
	return new ApiError(
		400,
		"future_date",
		"the purchase date cannot be later than today",
	);
}

/** The Shopper's own Receipt, or a 404 for anyone else's (and for none). */
export async function ownedReceipt(
	db: Db | Tx,
	ownerSub: string,
	receiptId: string,
	opts: { forUpdate?: boolean } = {},
): Promise<Receipt> {
	if (!/^[0-9a-f-]{36}$/i.test(receiptId)) throw notFound();
	const query = db
		.select()
		.from(receipt)
		.where(and(eq(receipt.id, receiptId), eq(receipt.ownerSub, ownerSub)));
	const [row] = await (opts.forUpdate ? query.for("update") : query);
	if (!row) throw notFound();
	return row;
}
