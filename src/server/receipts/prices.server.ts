/**
 * Receipt Prices (match.receipt-price, price.receipt-is-in-store, research
 * R5, R7): a matched item line of a confirmed Receipt is an In-store price
 * for its Product at that Store on that day, written into the
 * `receipts-<country>` Source through 001's interval writer. A loyalty
 * discount makes it a Card price at the effective amount and the printed
 * amount a Shelf price; another discount makes it a Promo price. Deposits
 * are not part of the Price. Lines with no Product write no Price: they are
 * priced only from the Shopper's own Receipts. A line edited after confirm
 * closes the receipt Prices it no longer gives.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { addDays } from "#/lib/dates";
import {
	applyPrices,
	type IntervalRun,
	type PriceObservation,
} from "../collect/intervals.server";
import {
	type PriceKind,
	price,
	product,
	type ReceiptLine,
	receiptLine,
	source,
} from "../db/schema.server";
import type { Tx } from "../db.server";

export interface PriceContext {
	storeId: string;
	countryCode: string;
	/** The purchase day in the Country's time zone. */
	day: string;
	/** The Country's time zone, such as Europe/London. */
	timeZone: string;
	/** The Chain's Loyalty card name, such as Clubcard. */
	loyaltyCardName: string | null;
}

const LOYALTY = /club\s*card|nectar|more card|lidl plus|\bcard\b|карт/i;

/** A discount line that a Loyalty card gives. */
export function isLoyaltyDiscount(
	name: string,
	loyaltyCardName: string | null,
): boolean {
	if (
		loyaltyCardName &&
		name.toLowerCase().includes(loyaltyCardName.toLowerCase())
	)
		return true;
	return LOYALTY.test(name);
}

interface PackSize {
	sizeQuantity: number | null;
	sizeUnit: "g" | "ml" | "piece" | null;
	packCount: number;
}

/** One pack's amount: per pack for piece lines, per Product size for weight lines. */
function perPack(
	line: Pick<ReceiptLine, "quantity" | "quantityUnit">,
	amountMinor: number,
	size: PackSize,
): number | null {
	if (line.quantity <= 0) return null;
	if (line.quantityUnit === "piece")
		return Math.round(amountMinor / line.quantity);
	if (size.sizeUnit !== "g" || size.sizeQuantity === null) return null;
	const grams = size.sizeQuantity * size.packCount;
	return Math.round((amountMinor / (line.quantity * 1000)) * grams);
}

/** The observations one matched item line makes, the line's own kind first. */
export function observationsOf(
	line: ReceiptLine,
	adjusting: readonly ReceiptLine[],
	size: PackSize,
	ctx: PriceContext,
): PriceObservation[] {
	if (!line.productId) return [];
	const discounts = adjusting.filter((a) => a.kind === "discount");
	const printed = perPack(line, line.amountMinor, size);
	if (printed === null || printed <= 0) return [];
	const base = {
		productId: line.productId,
		storeId: ctx.storeId,
		validFrom: null,
		validTo: null,
		mayIncludeCard: false,
	};
	const shelf: PriceObservation = {
		...base,
		kind: "shelf",
		amountMinor: printed,
	};
	if (discounts.length === 0) return [shelf];
	// A discount only lowers the amount, whatever sign it was stored with.
	const saved = discounts.reduce((sum, d) => sum + Math.abs(d.amountMinor), 0);
	const effective = perPack(line, line.amountMinor - saved, size);
	if (effective === null || effective <= 0 || effective >= printed)
		return [shelf];
	const kind: PriceKind = discounts.some((d) =>
		isLoyaltyDiscount(d.name, ctx.loyaltyCardName),
	)
		? "card"
		: "promo";
	return [{ ...base, kind, amountMinor: effective }, shelf];
}

async function receiptSource(
	tx: Tx,
	ctx: PriceContext,
): Promise<{ id: string }> {
	const [src] = await tx
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, `receipts-${ctx.countryCode.toLowerCase()}`));
	if (!src) throw new Error(`no receipts Source for ${ctx.countryCode}`);
	return src;
}

/**
 * Writes the receipt Prices of the given item lines and links each line to
 * the Price of its own kind. A Receipt older than what the Source already
 * holds for the same Product, Store and kind changes nothing there.
 * Returns how many lines got a Price; `linked` collects the ids of the
 * Prices it linked to a line.
 */
export async function writeReceiptPrices(
	tx: Tx,
	ctx: PriceContext,
	items: readonly ReceiptLine[],
	allLines: readonly ReceiptLine[],
	linked: Set<number> = new Set(),
): Promise<number> {
	const matched = items.filter((l) => l.kind === "item" && l.productId);
	if (matched.length === 0) return 0;
	const src = await receiptSource(tx, ctx);
	const sizes = new Map(
		(
			await tx
				.select({
					id: product.id,
					sizeQuantity: product.sizeQuantity,
					sizeUnit: product.sizeUnit,
					packCount: product.packCount,
				})
				.from(product)
				.where(
					inArray(
						product.id,
						matched.map((l) => l.productId ?? ""),
					),
				)
		).map((p) => [p.id, p]),
	);
	const run: IntervalRun = {
		sourceId: src.id,
		runId: null,
		forDate: ctx.day,
		coverage: "partial",
	};
	let written = 0;
	for (const line of matched) {
		const size = sizes.get(line.productId ?? "");
		if (!size) continue;
		const adjusting = allLines.filter((a) => a.adjustsLineId === line.id);
		const wanted = observationsOf(line, adjusting, size, ctx);
		if (wanted.length === 0) continue;
		const open = await tx
			.select()
			.from(price)
			.where(
				and(
					eq(price.sourceId, src.id),
					eq(price.productId, line.productId ?? ""),
					eq(price.storeId, ctx.storeId),
					isNull(price.seenTo),
				),
			);
		const newer = (kind: PriceKind) =>
			open.some(
				(row) =>
					row.kind === kind && (row.lastSeenOn ?? row.seenFrom) > ctx.day,
			);
		const fresh = wanted.filter((o) => !newer(o.kind));
		if (fresh.length === 0) continue;
		await applyPrices(tx, run, fresh, new Set());
		const own = wanted[0];
		if (!own) continue;
		const rows = await tx
			.select({ id: price.id, kind: price.kind })
			.from(price)
			.where(
				and(
					eq(price.sourceId, src.id),
					eq(price.productId, line.productId ?? ""),
					eq(price.storeId, ctx.storeId),
					isNull(price.seenTo),
					inArray(
						price.kind,
						fresh.map((o) => o.kind),
					),
				),
			);
		for (const row of rows) {
			linked.add(row.id);
			await tx
				.update(price)
				.set({ receiptLineId: line.id })
				.where(eq(price.id, row.id));
		}
		const ownRow = rows.find((r) => r.kind === own.kind);
		await tx
			.update(receiptLine)
			.set({ priceId: ownRow?.id ?? null })
			.where(eq(receiptLine.id, line.id));
		if (ownRow) written += 1;
	}
	return written;
}

/**
 * After lines of a confirmed Receipt change, added or deleted: writes the
 * receipt Prices the lines give now, and closes the open ones still linked
 * to these lines that they no longer give (a deleted line, a cleared or
 * changed Product, a removed discount). A closed Price ends the day before
 * the Receipt, or on its first day when it began that day. Returns how many
 * Prices were written or closed.
 */
export async function rewriteReceiptPrices(
	tx: Tx,
	ctx: PriceContext,
	lineIds: readonly string[],
	allLines: readonly ReceiptLine[],
): Promise<number> {
	const linked = new Set<number>();
	const items = allLines.filter((l) => lineIds.includes(l.id));
	const written = await writeReceiptPrices(tx, ctx, items, allLines, linked);
	if (lineIds.length === 0) return written;
	const src = await receiptSource(tx, ctx);
	const stale = (
		await tx
			.select({ id: price.id })
			.from(price)
			.where(
				and(
					eq(price.sourceId, src.id),
					inArray(price.receiptLineId, [...lineIds]),
					isNull(price.seenTo),
				),
			)
	)
		.map((row) => row.id)
		.filter((id) => !linked.has(id));
	if (stale.length === 0) return written;
	await tx
		.update(price)
		.set({
			seenTo: sql`greatest(${price.seenFrom}, ${addDays(ctx.day, -1)}::date)`,
		})
		.where(inArray(price.id, stale));
	await tx
		.update(receiptLine)
		.set({ priceId: null })
		.where(inArray(receiptLine.priceId, stale));
	return written + stale.length;
}
