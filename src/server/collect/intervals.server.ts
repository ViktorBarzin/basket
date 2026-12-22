/**
 * Price intervals (data-model.md `price.seen_from`, `price.seen_to`,
 * `price.last_seen_on`, research R8). A run opens a row only when an amount
 * changes or a Product, Store and kind is new; an unchanged amount moves
 * nothing but `last_seen_on` (partial Sources). A changed amount closes the
 * open row the day before and opens a new one. A snapshot Source closes the
 * rows of everything missing from a complete day. A run for a day before
 * an open row's last sighting leaves that row alone, so an old file or a
 * `--date` in the past never replaces today's Price.
 */
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";

import { addDays } from "#/lib/dates";
import { type PriceKind, price, product } from "../db/schema.server";
import type { Tx } from "../db.server";

export interface PriceObservation {
	productId: string;
	storeId: string | null;
	kind: PriceKind;
	amountMinor: number;
	validFrom: string | null;
	validTo: string | null;
	mayIncludeCard: boolean;
}

export interface IntervalRun {
	sourceId: string;
	/** Null for receipt Sources, which have no Runs. */
	runId: string | null;
	forDate: string;
	coverage: "snapshot" | "partial";
	/**
	 * Snapshot Sources: the `for_date` of the Source's latest ok Run before
	 * this one, its last sighting of every open row. Null or absent: none.
	 */
	latestOkForDate?: string | null;
}

/** A snapshot run for a day before the Source's latest ok Run. */
export function isBehind(run: IntervalRun): boolean {
	return (
		run.coverage === "snapshot" &&
		run.latestOkForDate != null &&
		run.latestOkForDate > run.forDate
	);
}

const CHUNK = 1000;

function keyOf(o: {
	productId: string;
	storeId: string | null;
	kind: string;
}): string {
	return `${o.productId}|${o.storeId ?? ""}|${o.kind}`;
}

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size)
		out.push(items.slice(i, i + size));
	return out;
}

/**
 * Writes one batch of observations of one run. `seen` collects the ids of
 * the open rows this run confirmed, for closeMissing. Returns the number of
 * intervals opened (`run.prices_changed`).
 */
export async function applyPrices(
	tx: Tx,
	run: IntervalRun,
	observations: readonly PriceObservation[],
	seen: Set<number>,
): Promise<number> {
	const latest = new Map<string, PriceObservation>();
	for (const o of observations) latest.set(keyOf(o), o);
	if (latest.size === 0) return 0;

	const productIds = [...new Set([...latest.values()].map((o) => o.productId))];
	const open = new Map<string, typeof price.$inferSelect>();
	for (const ids of chunks(productIds)) {
		const rows = await tx
			.select()
			.from(price)
			.where(
				and(
					eq(price.sourceId, run.sourceId),
					isNull(price.seenTo),
					inArray(price.productId, ids),
				),
			);
		for (const row of rows) open.set(keyOf(row), row);
	}

	const previousDay = addDays(run.forDate, -1);
	const behind = isBehind(run);
	const inserts: (typeof price.$inferInsert)[] = [];
	const toClose: number[] = [];
	const sighted: number[] = [];
	let changed = 0;

	for (const [key, o] of latest) {
		const row = open.get(key);
		const fresh = {
			amountMinor: o.amountMinor,
			validFrom: o.validFrom,
			validTo: o.validTo,
			mayIncludeCard: o.mayIncludeCard,
		};
		if (
			row &&
			(behind ||
				row.seenFrom > run.forDate ||
				(row.lastSeenOn !== null && row.lastSeenOn > run.forDate))
		) {
			// A look at an earlier day than the row's last sighting: it stays.
			seen.add(row.id);
			continue;
		}
		if (
			row &&
			(row.amountMinor === o.amountMinor || row.seenFrom === run.forDate)
		) {
			// Same amount, or a second look on the row's first day: keep the row.
			seen.add(row.id);
			const differs =
				row.amountMinor !== o.amountMinor ||
				row.validFrom !== o.validFrom ||
				row.validTo !== o.validTo ||
				row.mayIncludeCard !== o.mayIncludeCard;
			if (differs)
				await tx
					.update(price)
					.set({
						...fresh,
						...(run.coverage === "partial" ? { lastSeenOn: run.forDate } : {}),
					})
					.where(eq(price.id, row.id));
			else if (run.coverage === "partial" && row.lastSeenOn !== run.forDate)
				sighted.push(row.id);
			continue;
		}
		if (row) toClose.push(row.id);
		changed += 1;
		inserts.push({
			productId: o.productId,
			storeId: o.storeId,
			sourceId: run.sourceId,
			kind: o.kind,
			...fresh,
			seenFrom: run.forDate,
			// A newer complete day did not list it, so it held that one day only.
			...(behind ? { seenTo: run.forDate } : {}),
			lastSeenOn: run.coverage === "partial" ? run.forDate : null,
			runId: run.runId,
		});
	}

	for (const ids of chunks(toClose))
		await tx
			.update(price)
			.set({ seenTo: previousDay })
			.where(inArray(price.id, ids));
	for (const ids of chunks(sighted))
		await tx
			.update(price)
			.set({ lastSeenOn: run.forDate })
			.where(inArray(price.id, ids));
	for (const rows of chunks(inserts)) {
		const created = await tx
			.insert(price)
			.values(rows)
			.returning({ id: price.id });
		for (const r of created) seen.add(r.id);
	}
	return changed;
}

/**
 * Snapshot Sources, after a complete day: closes every open row of the
 * Source that the run did not see, the day before `forDate`. A run behind
 * the Source's latest ok Run closes nothing, since a newer day listed those
 * rows; a row first seen after `forDate` is never closed by it.
 */
export async function closeMissing(
	tx: Tx,
	run: IntervalRun,
	seen: ReadonlySet<number>,
): Promise<number> {
	if (isBehind(run)) return 0;
	const rows = await tx
		.select({ id: price.id })
		.from(price)
		.where(
			and(
				eq(price.sourceId, run.sourceId),
				isNull(price.seenTo),
				lte(price.seenFrom, run.forDate),
			),
		);
	const missing = rows.map((r) => r.id).filter((id) => !seen.has(id));
	const previousDay = addDays(run.forDate, -1);
	for (const ids of chunks(missing))
		await tx
			.update(price)
			.set({ seenTo: sql`greatest(${price.seenFrom}, ${previousDay}::date)` })
			.where(inArray(price.id, ids));
	return missing.length;
}

/**
 * A Product seen with a new size: a new Product row takes over the code and
 * the old one points at it (`product.superseded_by`), so the old Prices keep
 * their unit price. The old Product's open rows from this Source close.
 * Returns the new Product's id.
 */
export async function supersedeProduct(
	tx: Tx,
	run: IntervalRun,
	old: typeof product.$inferSelect,
	next: Pick<
		typeof product.$inferInsert,
		| "name"
		| "brand"
		| "sizeQuantity"
		| "sizeUnit"
		| "packCount"
		| "sourceSize"
		| "ean"
		| "imageUrl"
		| "imageSourceId"
		| "raw"
	>,
): Promise<string> {
	// Out of the unique (chain_id, code) index first, then the new row.
	await tx
		.update(product)
		.set({ supersededBy: old.id })
		.where(eq(product.id, old.id));
	const [created] = await tx
		.insert(product)
		.values({
			chainId: old.chainId,
			code: old.code,
			...next,
			productTypeId: old.productTypeId,
			typeSource: old.typeSource,
			firstSeenRunId: run.runId,
		})
		.returning({ id: product.id });
	if (!created) throw new Error("product insert returned no row");
	await tx
		.update(product)
		.set({ supersededBy: created.id })
		.where(eq(product.id, old.id));
	await tx
		.update(price)
		.set({
			seenTo: sql`greatest(${price.seenFrom}, ${addDays(run.forDate, -1)}::date)`,
		})
		.where(
			and(
				eq(price.productId, old.id),
				eq(price.sourceId, run.sourceId),
				isNull(price.seenTo),
			),
		);
	return created.id;
}
