/**
 * Rhythm (research R8): how often a Shopper buys one Product type in one
 * Country, from the gaps between their Purchases. Computed on read, never
 * stored. Pure, with no server imports.
 *
 * 1. Purchases on the same day merge. Each Purchase's units are its size
 *    in the type's unit divided by the usual size (the median pack size),
 *    or its packs when the size is unknown.
 * 2. Fewer than two purchase days give no Rhythm (rhythm.needs-two-purchases).
 * 3. The usual gap is the median gap; the gap per unit is the median of each
 *    gap divided by the units bought at its start.
 * 4. Next due = last day + gap per unit * last units (rhythm.quantity-aware).
 * 5. Due on a Trip date when next due <= that date, and abandoned when the
 *    date is more than twice the usual gap past next due (due.drops-abandoned).
 */
import { addDays, daysBetween } from "./dates";

export interface RhythmPurchase {
	/** The purchase day in the Country's time zone. */
	day: string;
	/** Packs bought: the quantity, or 1 for a line sold by weight. */
	packs: number;
	/** The total size in the type's unit, or null when unknown. */
	size: number | null;
}

export interface Rhythm {
	/** The median pack size in the type's unit; null when no size is known. */
	usualSize: number | null;
	usualGapDays: number;
	gapPerUnitDays: number;
	lastDay: string;
	lastUnits: number;
	nextDue: string;
}

export function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length === 0) return Number.NaN;
	if (sorted.length % 2 === 1) return sorted[mid] ?? Number.NaN;
	return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function rhythm(purchases: readonly RhythmPurchase[]): Rhythm | null {
	const packSizes = purchases
		.filter((p) => p.size !== null && p.packs > 0)
		.map((p) => (p.size ?? 0) / p.packs);
	const usualSize = packSizes.length > 0 ? median(packSizes) : null;

	const unitsByDay = new Map<string, number>();
	for (const p of purchases) {
		const units =
			usualSize !== null && usualSize > 0 && p.size !== null
				? p.size / usualSize
				: p.packs;
		unitsByDay.set(p.day, (unitsByDay.get(p.day) ?? 0) + units);
	}
	const days = [...unitsByDay.keys()].sort();
	if (days.length < 2) return null;

	const gaps: number[] = [];
	const perUnit: number[] = [];
	for (let i = 0; i + 1 < days.length; i += 1) {
		const from = days[i] ?? "";
		const gap = daysBetween(from, days[i + 1] ?? from);
		gaps.push(gap);
		perUnit.push(gap / Math.max(unitsByDay.get(from) ?? 1, Number.EPSILON));
	}
	const lastDay = days[days.length - 1] ?? "";
	const lastUnits = unitsByDay.get(lastDay) ?? 1;
	const gapPerUnitDays = median(perUnit);
	return {
		usualSize,
		usualGapDays: median(gaps),
		gapPerUnitDays,
		lastDay,
		lastUnits,
		nextDue: addDays(lastDay, Math.round(gapPerUnitDays * lastUnits)),
	};
}

/** More than twice the usual gap past its next due date (due.drops-abandoned). */
export function isAbandoned(r: Rhythm, tripDate: string): boolean {
	return daysBetween(r.nextDue, tripDate) > 2 * r.usualGapDays;
}

/** Due on or before the Trip date, and not abandoned (due.lists-due-types). */
export function isDue(r: Rhythm, tripDate: string): boolean {
	return r.nextDue <= tripDate && !isAbandoned(r, tripDate);
}
