/** Rhythm per research R8: medians of the gaps between purchase days. */
import { describe, expect, test } from "bun:test";

import { addDays } from "./dates";
import { isAbandoned, isDue, type RhythmPurchase, rhythm } from "./rhythm";

const TODAY = "2026-12-22";

function milk(daysAgo: number[], packs = 1): RhythmPurchase[] {
	return daysAgo.map((d) => ({
		day: addDays(TODAY, -d),
		packs,
		size: 1136 * packs,
	}));
}

describe("rhythm", () => {
	test("rhythm.needs-two-purchases: one purchase day gives no Rhythm", () => {
		expect(rhythm([])).toBeNull();
		expect(rhythm(milk([3]))).toBeNull();
	});

	test("rhythm.needs-two-purchases: Purchases on the same day merge into one purchase day", () => {
		expect(rhythm(milk([3, 3]))).toBeNull();
		const r = rhythm([...milk([10]), ...milk([3, 3])]);
		expect(r?.lastUnits).toBe(2);
	});

	test("the usual size is the median pack size", () => {
		const r = rhythm([
			{ day: addDays(TODAY, -21), packs: 1, size: 568 },
			{ day: addDays(TODAY, -14), packs: 1, size: 1136 },
			{ day: addDays(TODAY, -7), packs: 1, size: 1136 },
		]);
		expect(r?.usualSize).toBe(1136);
	});

	test("a type with no known size counts packs, and has no usual size", () => {
		const r = rhythm([
			{ day: addDays(TODAY, -14), packs: 1, size: null },
			{ day: addDays(TODAY, -7), packs: 1, size: null },
		]);
		expect(r?.usualSize).toBeNull();
		expect(r?.usualGapDays).toBe(7);
		expect(r?.nextDue).toBe(TODAY);
	});

	test("the usual gap is the median gap, and one long gap does not move it", () => {
		const r = rhythm(milk([45, 38, 31, 24, 3]));
		expect(r?.usualGapDays).toBe(7);
	});

	test("rhythm.quantity-aware: buying 2 packs pushes the next due date out twice as far", () => {
		const one = rhythm(milk([21, 14, 7]));
		const two = rhythm([...milk([21, 14]), ...milk([7], 2)]);
		expect(one?.nextDue).toBe(TODAY);
		expect(two?.nextDue).toBe(addDays(TODAY, 7));
	});

	test("due.lists-due-types: milk bought every 6 to 8 days and last bought 7 days ago is due today", () => {
		const r = rhythm(milk([35, 29, 21, 14, 7]));
		expect(r).not.toBeNull();
		if (!r) return;
		expect(isDue(r, TODAY)).toBe(true);
		expect(isDue(r, addDays(TODAY, -1))).toBe(false);
	});

	test("due.drops-abandoned: a type overdue by more than twice its usual gap is not due", () => {
		const r = rhythm(milk([50, 43, 36]));
		expect(r).not.toBeNull();
		if (!r) return;
		// Next due 29 days ago; 29 > 2 * 7.
		expect(isAbandoned(r, TODAY)).toBe(true);
		expect(isDue(r, TODAY)).toBe(false);
		// Exactly twice the gap is still due.
		expect(isDue(r, addDays(r.nextDue, 14))).toBe(true);
	});

	test("due.drops-abandoned: it is due again after a new Purchase", () => {
		const r = rhythm(milk([50, 43, 36, 7]));
		expect(r).not.toBeNull();
		if (!r) return;
		expect(isAbandoned(r, TODAY)).toBe(false);
		expect(isDue(r, TODAY)).toBe(true);
	});
});
