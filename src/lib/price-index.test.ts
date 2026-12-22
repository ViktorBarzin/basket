import { describe, expect, test } from "bun:test";

import {
	type IndexCell,
	type IndexOptions,
	priceIndex,
	referenceQuantity,
	type TypeBest,
} from "./price-index";

// A hand-worked dairy Category: five Product types, four Chains.
const REF = {
	milk: referenceQuantity("ml", 500, 2500), // 1.5 L
	butter: referenceQuantity("g", 200, 500), // 0.35 kg
	cheese: referenceQuantity("g", 300, 500), // 0.4 kg
	yogurt: referenceQuantity("g", 400, 600), // 0.5 kg
	eggs: referenceQuantity("piece", 6, 12), // 9 pieces
};
type T = keyof typeof REF;

function row(
	chain: string,
	type: T,
	unitNoCard: number | null,
	unitWithCard: number | null = unitNoCard,
): TypeBest {
	return {
		chain,
		category: "dairy-eggs",
		type,
		unitNoCard,
		unitWithCard,
		referenceQuantity: REF[type],
	};
}

const DAIRY: TypeBest[] = [
	row("gb-a", "milk", 100),
	row("gb-a", "butter", 800),
	row("gb-a", "cheese", 1000),
	row("gb-a", "yogurt", 300),
	row("gb-a", "eggs", 25),
	row("gb-b", "milk", 90),
	row("gb-b", "butter", 850),
	row("gb-b", "cheese", 950),
	row("gb-b", "yogurt", 320),
	row("gb-c", "milk", 110),
	row("gb-c", "butter", 780),
	row("gb-c", "cheese", 1100),
	row("gb-c", "yogurt", 280, 250),
	row("gb-c", "eggs", 22),
	row("gb-d", "milk", 95),
];

const OFF: IndexOptions = {
	cards: false,
	cardsHeld: new Set(),
	minCoverage: 0.5,
};

function cell(cells: IndexCell[], chain: string): IndexCell {
	const found = cells.find((c) => c.chain === chain);
	if (!found) throw new Error(`no cell for ${chain}`);
	return found;
}

describe("priceIndex", () => {
	test("index.per-chain-per-category: a total is the sum of best unit price times reference quantity, rounded once", () => {
		const cells = priceIndex(DAIRY, OFF);
		// 100*1.5 + 800*0.35 + 1000*0.4 + 300*0.5
		expect(cell(cells, "gb-a").totalMinor).toBe(980);
		// 135 + 297.5 + 380 + 160 = 972.5, rounded once
		expect(cell(cells, "gb-b").totalMinor).toBe(973);
		expect(cell(cells, "gb-c").totalMinor).toBe(1018);
		expect(cell(cells, "gb-b").cheapest).toBe(true);
		expect(cell(cells, "gb-a").vsCheapestPct).toBe(0.7);
		expect(cell(cells, "gb-c").vsCheapestPct).toBe(4.6);
		expect(cells.filter((c) => c.cheapest)).toHaveLength(1);
	});

	test("index.like-for-like: totals use only the types every ranked Chain prices", () => {
		const cells = priceIndex(DAIRY, OFF);
		// gb-b has no eggs, so eggs are left out of every ranked total.
		for (const chain of ["gb-a", "gb-b", "gb-c"]) {
			expect(cell(cells, chain).sharedTypes).toBe(4);
			// The drill-down marks these: the Prices that make up the total.
			expect(cell(cells, chain).shared).toEqual([
				"butter",
				"cheese",
				"milk",
				"yogurt",
			]);
		}
		expect(cell(cells, "gb-d").shared).toEqual(cell(cells, "gb-a").shared);
		expect(cell(cells, "gb-a").rank).toBe(2);
		expect(cell(cells, "gb-c").rank).toBe(3);
	});

	test("index.like-for-like: each Chain shows its coverage as n of m", () => {
		const cells = priceIndex(DAIRY, OFF);
		expect(
			["gb-a", "gb-b", "gb-c", "gb-d"].map((c) => [
				cell(cells, c).typesPriced,
				cell(cells, c).typesInCategory,
			]),
		).toEqual([
			[5, 5],
			[4, 5],
			[5, 5],
			[1, 5],
		]);
	});

	test("index.like-for-like: a Chain under minCoverage is shown unranked", () => {
		const d = cell(priceIndex(DAIRY, OFF), "gb-d");
		expect(d.ranked).toBe(false);
		expect(d.rank).toBeNull();
		expect(d.totalMinor).toBeNull();
		expect(d.cheapest).toBe(false);
	});

	test("index.like-for-like: under 3 shared types the Category has no ranking", () => {
		const thin = [
			row("gb-a", "milk", 100),
			row("gb-a", "butter", 800),
			row("gb-b", "milk", 90),
			row("gb-b", "butter", 850),
		];
		const cells = priceIndex(thin, OFF);
		expect(cells.every((c) => !c.ranked && c.rank === null)).toBe(true);
		expect(cells.every((c) => c.sharedTypes === 0)).toBe(true);
		expect(cells.every((c) => c.shared.length === 0)).toBe(true);
	});

	test("index.like-for-like: a Chain alone above minCoverage gets its total and no cheapest mark", () => {
		const lone = [
			...DAIRY.filter((r) => r.chain === "gb-a"),
			row("gb-d", "milk", 95),
		];
		const cells = priceIndex(lone, OFF);
		const a = cell(cells, "gb-a");
		expect(a.ranked).toBe(true);
		expect(a.totalMinor).toBe(
			Math.round(150 + 280 + 400 + 150 + 25 * REF.eggs),
		);
		expect(a.sharedTypes).toBe(5);
		expect(a.rank).toBeNull();
		expect(a.cheapest).toBe(false);
		expect(a.vsCheapestPct).toBeNull();
		expect(cells.some((c) => c.cheapest)).toBe(false);
		expect(cell(cells, "gb-d").ranked).toBe(false);
	});

	test("index.like-for-like: a weak Chain that cuts the shared types under 3 is dropped, so the others still rank", () => {
		// Each Chain prices 3 of the 4 types. gb-a and gb-b share milk,
		// butter and cheese; gb-c shares only milk and butter with them.
		const cut = [
			row("gb-a", "milk", 100),
			row("gb-a", "butter", 800),
			row("gb-a", "cheese", 1000),
			row("gb-b", "milk", 90),
			row("gb-b", "butter", 850),
			row("gb-b", "cheese", 950),
			row("gb-c", "milk", 80),
			row("gb-c", "butter", 700),
			row("gb-c", "yogurt", 300),
		];
		const cells = priceIndex(cut, OFF);
		expect(cell(cells, "gb-c").typesPriced).toBe(3);
		expect(cell(cells, "gb-a").typesPriced).toBe(3);
		// The tie on coverage goes to the Chain whose removal keeps the most
		// shared types.
		expect(cell(cells, "gb-c").ranked).toBe(false);
		expect(cell(cells, "gb-a").ranked).toBe(true);
		expect(cell(cells, "gb-b").ranked).toBe(true);
		expect(cell(cells, "gb-a").shared).toEqual(["butter", "cheese", "milk"]);
		// 150 + 280 + 400 = 830; 135 + 297.5 + 380 = 812.5
		expect(cell(cells, "gb-b").cheapest).toBe(true);
		expect(cell(cells, "gb-a").rank).toBe(2);
	});

	test("index.like-for-like: the lowest-coverage Chain is the one dropped", () => {
		// GB dairy as seen live: Aldi and M&S price 3 of 4, Asda 2 of 4.
		const gb = [
			row("gb-aldi", "milk", 100),
			row("gb-aldi", "butter", 800),
			row("gb-aldi", "cheese", 1000),
			row("gb-ms", "milk", 120),
			row("gb-ms", "butter", 900),
			row("gb-ms", "cheese", 1100),
			row("gb-asda", "milk", 95),
			row("gb-asda", "yogurt", 300),
		];
		const cells = priceIndex(gb, OFF);
		expect(cell(cells, "gb-asda").ranked).toBe(false);
		expect(cell(cells, "gb-aldi").cheapest).toBe(true);
		expect(cell(cells, "gb-ms").rank).toBe(2);
		expect(cell(cells, "gb-ms").sharedTypes).toBe(3);
	});

	test("index.like-for-like: tied totals share a rank", () => {
		const tied = [
			...DAIRY.filter((r) => r.chain === "gb-a"),
			...DAIRY.filter((r) => r.chain === "gb-a").map((r) => ({
				...r,
				chain: "gb-e",
			})),
		];
		const cells = priceIndex(tied, OFF);
		expect(cell(cells, "gb-a").rank).toBe(1);
		expect(cell(cells, "gb-e").rank).toBe(1);
		expect(cells.filter((c) => c.cheapest)).toHaveLength(2);
	});

	test("index.cards-toggle: card values count only for Chains whose card the Shopper holds", () => {
		const notHeld = cell(
			priceIndex(DAIRY, { ...OFF, cards: true, cardsHeld: new Set(["gb-a"]) }),
			"gb-c",
		);
		expect(notHeld.totalMinor).toBe(1018);
		expect(notHeld.usesCardPrices).toBe(false);
		const held = cell(
			priceIndex(DAIRY, { ...OFF, cards: true, cardsHeld: new Set(["gb-c"]) }),
			"gb-c",
		);
		// yogurt 250 instead of 280: 1018 - 140 + 125
		expect(held.totalMinor).toBe(1003);
		expect(held.usesCardPrices).toBe(true);
		const off = cell(
			priceIndex(DAIRY, { ...OFF, cardsHeld: new Set(["gb-c"]) }),
			"gb-c",
		);
		expect(off.totalMinor).toBe(1018);
	});
});
