import { describe, expect, test } from "bun:test";

import {
	inBand,
	ML_PER_PINT,
	parseSize,
	unitLabel,
	unitPriceMinor,
} from "./units";

describe("parseSize", () => {
	test("price.unit-price: pints become ml at 568 ml a pint", () => {
		expect(ML_PER_PINT).toBe(568);
		expect(parseSize("Cravendale Semi Skimmed Milk 2 Pints")).toEqual({
			quantity: 1136,
			unit: "ml",
			packCount: 1,
		});
		expect(parseSize("Whole Milk 1 pint")).toEqual({
			quantity: 568,
			unit: "ml",
			packCount: 1,
		});
	});

	test("reads litres, grams, kilograms and Bulgarian units", () => {
		expect(parseSize("Tesco Semi Skimmed Milk 2.272L, 4 Pints")).toEqual({
			quantity: 2272,
			unit: "ml",
			packCount: 1,
		});
		expect(parseSize("Butter 250g")).toEqual({
			quantity: 250,
			unit: "g",
			packCount: 1,
		});
		expect(parseSize("Potatoes 2kg")).toEqual({
			quantity: 2000,
			unit: "g",
			packCount: 1,
		});
		expect(parseSize("Прясно мляко 3% 1 л")).toEqual({
			quantity: 1000,
			unit: "ml",
			packCount: 1,
		});
		expect(parseSize("Народен Салам Телешки 750 гр SB")).toEqual({
			quantity: 750,
			unit: "g",
			packCount: 1,
		});
		expect(parseSize("Олио 1,5 л")).toEqual({
			quantity: 1500,
			unit: "ml",
			packCount: 1,
		});
		expect(parseSize("Wine 75cl")).toEqual({
			quantity: 750,
			unit: "ml",
			packCount: 1,
		});
	});

	test("reads multipacks and counts", () => {
		expect(parseSize("Water 6 x 1.5L")).toEqual({
			quantity: 1500,
			unit: "ml",
			packCount: 6,
		});
		expect(parseSize("Cola 4x330ml")).toEqual({
			quantity: 330,
			unit: "ml",
			packCount: 4,
		});
		// lidl.bg writes the Cyrillic "х" between count and size.
		expect(parseSize("Минерална вода 6 х 0.5 l")).toEqual({
			quantity: 500,
			unit: "ml",
			packCount: 6,
		});
		expect(parseSize("Free Range Eggs 12 pack")).toEqual({
			quantity: 12,
			unit: "piece",
			packCount: 1,
		});
		expect(parseSize("Яйца M 10 бр.")).toEqual({
			quantity: 10,
			unit: "piece",
			packCount: 1,
		});
	});

	test("gives null when no size is in the text", () => {
		expect(parseSize("Bananas Loose")).toBeNull();
		expect(parseSize("2 grapes")).toBeNull();
		expect(parseSize("")).toBeNull();
	});
});

describe("unitPriceMinor", () => {
	test("price.unit-price: per kg from grams", () => {
		expect(
			unitPriceMinor(185, { quantity: 250, unit: "g", packCount: 1 }),
		).toBe(740);
	});

	test("price.unit-price: per L from ml, with pack count", () => {
		expect(
			unitPriceMinor(450, { quantity: 1500, unit: "ml", packCount: 6 }),
		).toBe(50);
		expect(
			unitPriceMinor(145, { quantity: 2272, unit: "ml", packCount: 1 }),
		).toBe(63.82);
	});

	test("price.unit-price: per piece", () => {
		expect(
			unitPriceMinor(300, { quantity: 12, unit: "piece", packCount: 1 }),
		).toBe(25);
		expect(unitLabel("piece")).toBe("per piece");
		expect(unitLabel("g")).toBe("per kg");
		expect(unitLabel("ml")).toBe("per L");
	});

	test("price.unit-price: no size gives no unit price", () => {
		expect(unitPriceMinor(100, null)).toBeNull();
	});
});

describe("inBand", () => {
	const milk = { unit: "ml" as const, min: 500, max: 2500 };

	test("price.size-band: the band is inclusive and uses quantity times pack count", () => {
		expect(inBand({ quantity: 568, unit: "ml", packCount: 1 }, milk)).toBe(
			true,
		);
		expect(inBand({ quantity: 2272, unit: "ml", packCount: 1 }, milk)).toBe(
			true,
		);
		expect(inBand({ quantity: 500, unit: "ml", packCount: 1 }, milk)).toBe(
			true,
		);
		expect(inBand({ quantity: 2500, unit: "ml", packCount: 1 }, milk)).toBe(
			true,
		);
		expect(inBand({ quantity: 250, unit: "ml", packCount: 2 }, milk)).toBe(
			true,
		);
		expect(inBand({ quantity: 4544, unit: "ml", packCount: 1 }, milk)).toBe(
			false,
		);
		expect(inBand({ quantity: 1000, unit: "ml", packCount: 3 }, milk)).toBe(
			false,
		);
	});

	test("price.size-band: a Product with no size or another unit is outside every band", () => {
		expect(inBand(null, milk)).toBe(false);
		expect(inBand({ quantity: 1000, unit: "g", packCount: 1 }, milk)).toBe(
			false,
		);
	});
});
