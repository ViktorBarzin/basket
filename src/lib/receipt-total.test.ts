/** Effective amounts and the total check (research R5, R6). */
import { describe, expect, test } from "bun:test";

import {
	effectiveAmounts,
	type TotalLine,
	totalDifference,
} from "./receipt-total";

const milk: TotalLine = {
	id: "milk",
	kind: "item",
	amountMinor: 175,
	adjustsLineId: null,
};
const bread: TotalLine = {
	id: "bread",
	kind: "item",
	amountMinor: 120,
	adjustsLineId: null,
};
const saving: TotalLine = {
	id: "saving",
	kind: "discount",
	amountMinor: -30,
	adjustsLineId: "milk",
};

describe("receipt totals", () => {
	test("receipt.total-check: lines that miss the total by 0.40 give a difference of 40", () => {
		expect(totalDifference(335, [milk, bread])).toBe(40);
	});

	test("receipt.total-check: a zero difference clears the flag", () => {
		expect(totalDifference(295, [milk, bread])).toBe(0);
	});

	test("receipt.total-check: no total read gives no difference", () => {
		expect(totalDifference(null, [milk])).toBeNull();
	});

	test("receipt.discount-lines: a discount lowers the effective amount of the item it adjusts", () => {
		const amounts = effectiveAmounts([milk, bread, saving]);
		expect(amounts.get("milk")).toBe(145);
		expect(amounts.get("bread")).toBe(120);
		expect(amounts.has("saving")).toBe(false);
		expect(totalDifference(265, [milk, bread, saving])).toBe(0);
	});

	test("receipt.discount-lines: a deposit with no item still counts toward the total", () => {
		const deposit: TotalLine = {
			id: "dep",
			kind: "deposit",
			amountMinor: 10,
			adjustsLineId: null,
		};
		expect(totalDifference(305, [milk, bread, deposit])).toBe(0);
	});
});
