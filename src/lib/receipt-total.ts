/**
 * Receipt totals (research R5, R6). Pure, so the review page and the server
 * agree.
 *
 * - The effective amount of an item line is its own amount plus the
 *   discount and deposit lines that adjust it (receipt.discount-lines).
 * - The difference is the printed total minus every effective item amount
 *   and every discount or deposit that adjusts no item. Any non-zero
 *   difference flags the Receipt (receipt.total-check).
 */
export interface TotalLine {
	id: string;
	kind: "item" | "discount" | "deposit";
	amountMinor: number;
	adjustsLineId: string | null;
}

/** Item line id to its effective amount in minor units. */
export function effectiveAmounts(
	lines: readonly TotalLine[],
): Map<string, number> {
	const out = new Map<string, number>();
	for (const line of lines)
		if (line.kind === "item") out.set(line.id, line.amountMinor);
	for (const line of lines) {
		if (line.kind === "item" || line.adjustsLineId === null) continue;
		const base = out.get(line.adjustsLineId);
		if (base !== undefined)
			out.set(line.adjustsLineId, base + line.amountMinor);
	}
	return out;
}

/** Printed total minus what the lines add up to; null with no total. */
export function totalDifference(
	totalMinor: number | null,
	lines: readonly TotalLine[],
): number | null {
	if (totalMinor === null) return null;
	const amounts = effectiveAmounts(lines);
	let sum = 0;
	for (const value of amounts.values()) sum += value;
	for (const line of lines)
		if (
			line.kind !== "item" &&
			(line.adjustsLineId === null || !amounts.has(line.adjustsLineId))
		)
			sum += line.amountMinor;
	return totalMinor - sum;
}
