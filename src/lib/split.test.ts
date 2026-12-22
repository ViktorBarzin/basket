/**
 * The Split over hand-worked lists (outcome.split-is-optimal; research R2,
 * R3). Each file in `split-cases/` holds the settings, My stores, the
 * Due list, each item's cost per Store, and the answer worked by hand, with
 * the working. Costs and answers are written compactly; this file expands
 * them into `split()`'s input and its full `Split`.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

import {
	type NoOffer,
	type Offer,
	type Split,
	type SplitInput,
	type SplitItem,
	split,
} from "./split";

const Kind = z.enum(["shelf", "promo", "card"]);
const Cost = z.union([
	z.number().int().positive(),
	z.object({
		cost: z.number().int().positive(),
		kind: Kind.optional(),
		online: z.boolean().optional(),
		mayIncludeCard: z.boolean().optional(),
		size: z.string().optional(),
	}),
]);
const Reason = z.enum(["no_fresh_price", "pinned_brand_not_sold", "no_size"]);
const Case = z.object({
	title: z.string(),
	ids: z.array(z.string()).min(1),
	working: z.string().min(1),
	settings: z.object({
		country: z.enum(["GB", "BG"]),
		tripDate: z.string(),
		maxStores: z.number().int().min(1).max(5),
		minSavingMinor: z.number().int().min(0),
	}),
	stores: z.array(z.object({ id: z.string(), name: z.string() })),
	items: z.array(
		z.union([
			z.string(),
			z.object({ type: z.string(), quantity: z.number().int().min(1) }),
		]),
	),
	costs: z.record(z.string(), z.record(z.string(), Cost)),
	noOffers: z.record(z.string(), z.record(z.string(), Reason)),
	expected: z.object({
		stores: z.array(
			z.object({
				id: z.string(),
				totalMinor: z.number().int(),
				items: z.array(z.string()),
			}),
		),
		totalMinor: z.number().int(),
		cheapestSingle: z
			.object({
				id: z.string(),
				totalMinor: z.number().int(),
				itemsCompared: z.number().int(),
			})
			.nullable(),
		savingMinor: z.number().int().nullable(),
		skipped: z
			.object({
				id: z.string(),
				savingMinor: z.number().int(),
				onlyPrices: z.array(z.string()),
				onlyPricesMinor: z.number().int(),
			})
			.nullable(),
		unpriced: z.array(
			z.object({
				type: z.string(),
				reason: z.enum([
					"no_fresh_price",
					"pinned_brand_not_sold",
					"no_size",
					"only_at_skipped_store",
					"only_at_unused_store",
				]),
				store: z.string().optional(),
			}),
		),
	}),
});
type Case = z.infer<typeof Case>;

const DIR = resolve(import.meta.dir, "split-cases");

function loadCases(): Array<{ file: string; c: Case }> {
	return readdirSync(DIR)
		.filter((f) => f.endsWith(".json"))
		.sort()
		.map((file) => ({
			file,
			c: Case.parse(JSON.parse(readFileSync(resolve(DIR, file), "utf8"))),
		}));
}

function quantities(c: Case): Map<string, number> {
	return new Map(
		c.items.map((i) => (typeof i === "string" ? [i, 1] : [i.type, i.quantity])),
	);
}

function offerOf(
	c: Case,
	type: string,
	storeId: string,
	spec: z.infer<typeof Cost>,
): Offer {
	const s = typeof spec === "number" ? { cost: spec } : spec;
	return {
		productTypeId: type,
		storeId,
		productId: `${type}@${storeId}`,
		productName: `${type} at ${storeId}`,
		sizeLabel: s.size ?? "1 pcs",
		quantity: quantities(c).get(type) ?? 1,
		kind: s.kind ?? "shelf",
		costMinor: s.cost,
		online: s.online ?? false,
		mayIncludeCard: s.mayIncludeCard ?? false,
	};
}

function inputOf(c: Case): SplitInput {
	const offers: Offer[] = [];
	const noOffers: NoOffer[] = [];
	for (const type of quantities(c).keys())
		for (const store of c.stores) {
			const spec = c.costs[type]?.[store.id];
			if (spec !== undefined) offers.push(offerOf(c, type, store.id, spec));
			else
				noOffers.push({
					productTypeId: type,
					storeId: store.id,
					reason: c.noOffers[type]?.[store.id] ?? "no_fresh_price",
				});
		}
	return {
		...c.settings,
		stores: c.stores.map((s) => ({ storeId: s.id, name: s.name })),
		items: [...quantities(c).keys()],
		offers,
		noOffers,
	};
}

function expectedOf(c: Case): Split {
	const e = c.expected;
	const name = (id: string) => c.stores.find((s) => s.id === id)?.name ?? "";
	const item = (type: string, storeId: string): SplitItem => {
		const spec = c.costs[type]?.[storeId];
		if (spec === undefined)
			throw new Error(`${type} has no cost at ${storeId}`);
		const { storeId: _, ...rest } = offerOf(c, type, storeId, spec);
		return rest;
	};
	return {
		...c.settings,
		stores: e.stores.map((s) => ({
			storeId: s.id,
			name: name(s.id),
			totalMinor: s.totalMinor,
			items: s.items.map((t) => item(t, s.id)),
		})),
		totalMinor: e.totalMinor,
		cheapestSingle: e.cheapestSingle
			? {
					storeId: e.cheapestSingle.id,
					totalMinor: e.cheapestSingle.totalMinor,
					itemsCompared: e.cheapestSingle.itemsCompared,
				}
			: null,
		savingMinor: e.savingMinor,
		skipped: e.skipped
			? {
					storeId: e.skipped.id,
					savingMinor: e.skipped.savingMinor,
					onlyPrices: e.skipped.onlyPrices,
					onlyPricesMinor: e.skipped.onlyPricesMinor,
				}
			: null,
		unpriced: e.unpriced.map((u) => ({
			productTypeId: u.type,
			reason: u.reason,
			...(u.store ? { storeId: u.store } : {}),
		})),
	};
}

/** Every set of `k` of `n` indices, for the brute-force check. */
function sets(n: number, k: number): number[][] {
	if (k === 0) return [[]];
	if (n < k) return [];
	const withLast = sets(n - 1, k - 1).map((s) => [...s, n - 1]);
	return [...sets(n - 1, k), ...withLast];
}

/**
 * The lowest total any set of the same number of Stores gives on the items
 * the Split prices, by brute force over every set, apart from `split()`.
 */
function lowestTotalForSize(c: Case, result: Split): number {
	const priced = result.stores.flatMap((s) =>
		s.items.map((i) => i.productTypeId),
	);
	const k = Math.max(result.stores.length, 1);
	let lowest = Number.POSITIVE_INFINITY;
	for (const set of sets(c.stores.length, k)) {
		let total = 0;
		for (const type of priced) {
			const costs = set
				.map((i) => c.costs[type]?.[c.stores[i]?.id ?? ""])
				.filter((x) => x !== undefined)
				.map((x) => (typeof x === "number" ? x : x.cost));
			if (costs.length === 0) {
				total = Number.POSITIVE_INFINITY;
				break;
			}
			total += Math.min(...costs);
		}
		lowest = Math.min(lowest, total);
	}
	return priced.length === 0 ? 0 : lowest;
}

const cases = loadCases();

describe("split()", () => {
	for (const { file, c } of cases)
		test(`${c.ids[0]}: ${c.title} (${file})`, () => {
			expect(split(inputOf(c))).toEqual(expectedOf(c));
		});

	test("outcome.split-is-optimal: all 20 hand-worked lists give the lowest total", () => {
		expect(cases.length).toBe(20);
		for (const { file, c } of cases) {
			const result = split(inputOf(c));
			expect({ file, total: result.totalMinor }).toEqual({
				file,
				total: lowestTotalForSize(c, result),
			});
			expect(result.stores.length).toBeLessThanOrEqual(c.settings.maxStores);
			const sum = result.stores.reduce((s, st) => s + st.totalMinor, 0);
			expect(sum).toBe(result.totalMinor);
		}
	});

	test("outcome.split-instant: split() of 40 items over 20 Stores with N 5 runs in under 2 s", () => {
		const stores = Array.from({ length: 20 }, (_, i) => ({
			storeId: `s${i}`,
			name: `Store ${i}`,
		}));
		const items = Array.from({ length: 40 }, (_, i) => `t${i}`);
		// A fixed pseudo-random price per item and Store, with gaps.
		let seed = 7;
		const next = () => {
			seed = (seed * 48271) % 2147483647;
			return seed;
		};
		const offers: Offer[] = [];
		const noOffers: NoOffer[] = [];
		for (const t of items)
			for (const s of stores) {
				const r = next();
				if (r % 9 === 0)
					noOffers.push({
						productTypeId: t,
						storeId: s.storeId,
						reason: "no_fresh_price",
					});
				else
					offers.push({
						productTypeId: t,
						storeId: s.storeId,
						productId: `${t}@${s.storeId}`,
						productName: t,
						sizeLabel: "1 pcs",
						quantity: 1,
						kind: "shelf",
						costMinor: 100 + (r % 400),
						online: true,
						mayIncludeCard: false,
					});
			}
		const started = performance.now();
		const result = split({
			country: "GB",
			tripDate: "2026-12-22",
			maxStores: 5,
			minSavingMinor: 0,
			stores,
			items,
			offers,
			noOffers,
		});
		const ms = performance.now() - started;
		expect(result.stores.length).toBeGreaterThan(1);
		expect(result.stores.length).toBeLessThanOrEqual(5);
		expect(ms).toBeLessThan(2000);
	});
});
