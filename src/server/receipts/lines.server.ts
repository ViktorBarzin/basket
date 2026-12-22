/**
 * Editing a Receipt's lines (receipt.shopper-confirms, match.shopper-corrects):
 * the Shopper edits, adds and deletes lines before and after confirm. An
 * edit sets `edited`; a changed Product or Product type sets
 * `match_source = 'shopper'`, which a late match job never overwrites. An
 * edit after confirm keeps the Receipt confirmed and re-writes the line's
 * receipt Prices, closing the ones the line no longer gives.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, eq, max, sql } from "drizzle-orm";

import { dueKeys, priceKeys, receiptKeys } from "#/lib/query-keys";
import { nextStatus } from "#/lib/receipt-status";
import {
	type LineKind,
	product,
	productType,
	type QuantityUnit,
	type Receipt,
	type ReceiptLine,
	receipt,
	receiptLine,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";
import {
	futureDate,
	notFound,
	ownedReceipt,
	signedAmount,
	topicOf,
} from "./common.server";
import { priceContext } from "./confirm.server";
import { rewriteReceiptPrices } from "./prices.server";
import { afterToday, localDay, receiptTimeZone } from "./store.server";

/** A time as typed on the page: `YYYY-MM-DDTHH:mm`, read in the Receipt's Country. */
const LOCAL_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function validLocalMinute(value: string): boolean {
	if (!LOCAL_MINUTE.test(value)) return false;
	const at = new Date(`${value}:00Z`);
	return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value);
}

export interface LineFields {
	name?: string | undefined;
	quantity?: number | undefined;
	quantityUnit?: QuantityUnit | undefined;
	amountMinor?: number | undefined;
	kind?: LineKind | undefined;
	adjustsLineId?: string | null | undefined;
	/** A Product of the Receipt's Chain; clears the direct Product type. */
	productId?: string | null | undefined;
	/** A Product type, used when the line has no Product. */
	productTypeId?: string | null | undefined;
}

function invalid(message: string): ApiError {
	return new ApiError(400, "invalid_line", message);
}

function editable(r: Receipt): void {
	if (nextStatus(r.status, "edit") === null)
		throw new ApiError(
			409,
			"receipt_locked",
			`the lines of a ${r.status} Receipt cannot change`,
		);
}

async function lineOf(
	tx: Tx,
	ownerSub: string,
	lineId: string,
): Promise<{ line: ReceiptLine; receipt: Receipt }> {
	if (!/^[0-9a-f-]{36}$/i.test(lineId)) throw notFound("line");
	const [row] = await tx
		.select({ line: receiptLine, receipt })
		.from(receiptLine)
		.innerJoin(receipt, eq(receipt.id, receiptLine.receiptId))
		.where(and(eq(receiptLine.id, lineId), eq(receipt.ownerSub, ownerSub)))
		.for("update");
	if (!row) throw notFound("line");
	return row;
}

/** The fields to write, checked against data-model.md `receipt_line`. */
async function checked(
	tx: Tx,
	r: Receipt,
	current: Partial<ReceiptLine> & { id?: string },
	fields: LineFields,
): Promise<Partial<typeof receiptLine.$inferInsert>> {
	const out: Partial<typeof receiptLine.$inferInsert> = {};
	if (fields.name !== undefined) {
		const name = fields.name.trim();
		if (name.length === 0 || name.length > 200)
			throw invalid("a line needs a name of 1 to 200 characters");
		out.name = name;
	}
	if (fields.quantity !== undefined) {
		if (!(fields.quantity > 0)) throw invalid("quantity must be above 0");
		out.quantity = fields.quantity;
	}
	if (fields.quantityUnit !== undefined) out.quantityUnit = fields.quantityUnit;
	if (fields.amountMinor !== undefined) {
		if (!Number.isInteger(fields.amountMinor))
			throw invalid("amount must be whole minor units");
		out.amountMinor = fields.amountMinor;
	}
	const kind = fields.kind ?? current.kind ?? "item";
	if (fields.kind !== undefined) out.kind = fields.kind;
	const amount = out.amountMinor ?? current.amountMinor;
	if (amount !== undefined && signedAmount(kind, amount) !== amount)
		out.amountMinor = signedAmount(kind, amount);
	if (kind === "item") {
		if (fields.adjustsLineId) throw invalid("an item line adjusts no line");
		out.adjustsLineId = null;
	} else if (fields.adjustsLineId !== undefined) {
		if (fields.adjustsLineId !== null) {
			if (fields.adjustsLineId === current.id)
				throw invalid("a line cannot adjust itself");
			const [target] = await tx
				.select({ kind: receiptLine.kind })
				.from(receiptLine)
				.where(
					and(
						eq(receiptLine.id, fields.adjustsLineId),
						eq(receiptLine.receiptId, r.id),
					),
				);
			if (target?.kind !== "item")
				throw invalid(
					"a discount or deposit adjusts an item line of the same Receipt",
				);
		}
		out.adjustsLineId = fields.adjustsLineId;
	}
	if (fields.productId !== undefined && fields.productId !== null) {
		const [found] = await tx
			.select({ id: product.id, chainId: product.chainId })
			.from(product)
			.where(eq(product.id, fields.productId));
		if (!found || (r.chainId !== null && found.chainId !== r.chainId))
			throw invalid("the Product must be one of the Receipt's Chain");
		out.productId = found.id;
		out.productTypeId = null;
		out.matchSource = "shopper";
	} else if (
		fields.productTypeId !== undefined &&
		fields.productTypeId !== null
	) {
		const [found] = await tx
			.select({ id: productType.id })
			.from(productType)
			.where(eq(productType.id, fields.productTypeId));
		if (!found) throw invalid("no such Product type");
		out.productId = null;
		out.productTypeId = found.id;
		out.matchSource = "shopper";
	} else if (fields.productId === null && fields.productTypeId === null) {
		out.productId = null;
		out.productTypeId = null;
		out.matchSource = "shopper";
	}
	return out;
}

/**
 * After a change: publish, and for a confirmed Receipt re-write the receipt
 * Prices of the changed lines and the items they adjust, deleted ones too.
 */
async function after(
	tx: Tx,
	r: Receipt,
	lineIds: readonly (string | null)[],
): Promise<void> {
	const topic = topicOf(r.ownerSub);
	let priced = 0;
	if (r.status === "confirmed") {
		const ctx = await priceContext(tx, r);
		const all = await tx
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.receiptId, r.id));
		const ids = lineIds.filter((id): id is string => id !== null);
		if (ctx) priced = await rewriteReceiptPrices(tx, ctx, ids, all);
	}
	await realtime.publishInTx(tx, topic, {
		type: "invalidate",
		keys:
			r.status === "confirmed"
				? [receiptKeys.all, dueKeys.all]
				: [receiptKeys.all],
		source: null,
	});
	if (priced > 0)
		await realtime.publishInTx(tx, null, {
			type: "invalidate",
			keys: [priceKeys.all],
			source: null,
		});
}

export async function updateLine(
	db: Db,
	ownerSub: string,
	lineId: string,
	fields: LineFields,
): Promise<string> {
	return db.transaction(async (tx) => {
		const { line, receipt: r } = await lineOf(tx, ownerSub, lineId);
		editable(r);
		const set = await checked(tx, r, line, fields);
		await tx
			.update(receiptLine)
			.set({ ...set, edited: true })
			.where(eq(receiptLine.id, lineId));
		await after(tx, r, [
			line.id,
			line.adjustsLineId,
			set.adjustsLineId ?? null,
		]);
		return r.id;
	});
}

export async function addLine(
	db: Db,
	ownerSub: string,
	receiptId: string,
	fields: LineFields & {
		name: string;
		quantity: number;
		amountMinor: number;
	},
): Promise<string> {
	return db.transaction(async (tx) => {
		const r = await ownedReceipt(tx, ownerSub, receiptId, { forUpdate: true });
		editable(r);
		const set = await checked(tx, r, {}, fields);
		const [last] = await tx
			.select({ position: max(receiptLine.position) })
			.from(receiptLine)
			.where(eq(receiptLine.receiptId, receiptId));
		const [row] = await tx
			.insert(receiptLine)
			.values({
				receiptId,
				position: (last?.position ?? -1) + 1,
				name: set.name ?? fields.name,
				quantity: set.quantity ?? fields.quantity,
				amountMinor: set.amountMinor ?? fields.amountMinor,
				...set,
				matchSource: set.matchSource ?? "shopper",
				edited: true,
			})
			.returning({ id: receiptLine.id });
		if (!row) throw new Error("receipt_line insert returned no row");
		await after(tx, r, [row.id, set.adjustsLineId ?? null]);
		return row.id;
	});
}

export async function deleteLine(
	db: Db,
	ownerSub: string,
	lineId: string,
): Promise<string> {
	return db.transaction(async (tx) => {
		const { line, receipt: r } = await lineOf(tx, ownerSub, lineId);
		editable(r);
		await tx.delete(receiptLine).where(eq(receiptLine.id, lineId));
		await after(tx, r, [line.id, line.adjustsLineId]);
		return r.id;
	});
}

/**
 * The Shopper sets the date or total when the read missed them.
 * `purchasedLocal` is the time printed on the paper, read in the Receipt's
 * Country as the read job does, so the browser's own zone plays no part.
 */
export async function updateReceiptDetails(
	db: Db,
	ownerSub: string,
	receiptId: string,
	fields: {
		purchasedAt?: Date | undefined;
		purchasedLocal?: string | undefined;
		totalMinor?: number | null | undefined;
	},
): Promise<void> {
	if (
		fields.purchasedLocal !== undefined &&
		!validLocalMinute(fields.purchasedLocal)
	)
		throw new ApiError(
			400,
			"invalid_date",
			"the purchase time must be a real date and time, YYYY-MM-DDTHH:mm",
		);
	await db.transaction(async (tx) => {
		const r = await ownedReceipt(tx, ownerSub, receiptId, { forUpdate: true });
		if (r.status !== "read" && r.status !== "unreadable")
			throw new ApiError(
				409,
				"receipt_locked",
				`the date and total of a ${r.status} Receipt cannot change`,
			);
		const timeZone =
			fields.purchasedLocal !== undefined || fields.purchasedAt
				? await receiptTimeZone(tx, r)
				: null;
		if (
			timeZone &&
			((fields.purchasedLocal !== undefined &&
				afterToday(fields.purchasedLocal.slice(0, 10), timeZone)) ||
				(fields.purchasedAt &&
					afterToday(localDay(fields.purchasedAt, timeZone), timeZone)))
		)
			throw futureDate();
		await tx
			.update(receipt)
			.set({
				...(fields.purchasedAt ? { purchasedAt: fields.purchasedAt } : {}),
				...(fields.purchasedLocal !== undefined && timeZone
					? {
							purchasedAt: sql`(${fields.purchasedLocal.replace("T", " ")}::timestamp at time zone ${timeZone})`,
						}
					: {}),
				...(fields.totalMinor !== undefined
					? { totalMinor: fields.totalMinor }
					: {}),
			})
			.where(eq(receipt.id, receiptId));
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [receiptKeys.all],
			source: null,
		});
	});
}
