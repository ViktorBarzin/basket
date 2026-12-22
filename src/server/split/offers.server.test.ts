/**
 * Offers (research R1): the pure `offers()` over in-memory Price rows, and
 * `loadOfferRows` on the test database (split.fresh-prices-only).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { addDays } from "#/lib/dates";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainId,
	makeProduct,
	makeStore,
	typeId,
} from "#/test/receipts-data.server";
import { price, source } from "../db/schema.server";
import {
	foldBrand,
	loadOfferRows,
	type OfferRow,
	type OffersInput,
	offers,
} from "./offers.server";

const MILK = "milk";
const COFFEE = "coffee";
const TESCO = "chain-tesco";
const SAINSBURYS = "chain-sainsburys";

function row(over: Partial<OfferRow>): OfferRow {
	return {
		productId: "p1",
		productTypeId: MILK,
		productName: "Semi Skimmed Milk 2 Pints",
		brand: null,
		sizeQuantity: 1136,
		sizeUnit: "ml",
		packCount: 1,
		chainId: TESCO,
		storeId: null,
		sourceKind: "online",
		kind: "shelf",
		amountMinor: 145,
		mayIncludeCard: false,
		...over,
	};
}

function input(over: Partial<OffersInput>): OffersInput {
	return {
		items: [{ productTypeId: MILK, quantity: 1 }],
		stores: [{ storeId: "s-tesco", chainId: TESCO }],
		types: [
			{ id: MILK, unit: "ml", bandMin: 500, bandMax: 2500 },
			{ id: COFFEE, unit: "g", bandMin: 200, bandMax: 250 },
		],
		rows: [],
		heldChains: new Set(),
		pins: new Map(),
		...over,
	};
}

describe("offers()", () => {
	test("split.any-brand-default: the cheapest Product by unit price inside the size band wins", () => {
		const result = offers(
			input({
				rows: [
					row({ productId: "p-2pt", amountMinor: 145, sizeQuantity: 1136 }),
					// 4 pints at 165 is 72.6 per litre; 2 pints at 145 is 127.6.
					row({
						productId: "p-4pt",
						productName: "Milk 4 Pints",
						amountMinor: 165,
						sizeQuantity: 2272,
					}),
				],
			}),
		);
		expect(result.offers.map((o) => o.productId)).toEqual(["p-4pt"]);
	});

	test("split.any-brand-default: a Product outside the band is not a candidate", () => {
		const result = offers(
			input({
				rows: [
					row({ productId: "p-in", amountMinor: 145 }),
					// 6 litres for 300 is cheaper per litre but outside 500..2500 ml.
					row({ productId: "p-out", amountMinor: 300, sizeQuantity: 6000 }),
				],
			}),
		);
		expect(result.offers.map((o) => o.productId)).toEqual(["p-in"]);
	});

	test("split.any-brand-default: a bigger pack in the band is costed as the pack bought and shows its size", () => {
		const result = offers(
			input({
				items: [{ productTypeId: MILK, quantity: 2 }],
				rows: [
					row({ productId: "p-4pt", amountMinor: 165, sizeQuantity: 2272 }),
				],
			}),
		);
		expect(result.offers[0]).toMatchObject({
			productId: "p-4pt",
			costMinor: 330,
			quantity: 2,
			sizeLabel: "2,272 ml",
		});
	});

	test("split.shows-sources: an Online price is marked online", () => {
		const result = offers(input({ rows: [row({ sourceKind: "online" })] }));
		expect(result.offers[0]?.online).toBe(true);
		const leaflet = offers(input({ rows: [row({ sourceKind: "leaflet" })] }));
		expect(leaflet.offers[0]?.online).toBe(false);
	});

	test("split.shows-sources: a gov-file Promo price with may_include_card is a Promo and marked may need a card", () => {
		const result = offers(
			input({
				stores: [{ storeId: "s-kaufland", chainId: "chain-kaufland" }],
				rows: [
					row({
						chainId: "chain-kaufland",
						storeId: "s-kaufland",
						sourceKind: "in_store",
						kind: "shelf",
						amountMinor: 200,
					}),
					row({
						chainId: "chain-kaufland",
						storeId: "s-kaufland",
						sourceKind: "in_store",
						kind: "promo",
						amountMinor: 150,
						mayIncludeCard: true,
					}),
				],
			}),
		);
		expect(result.offers[0]).toMatchObject({
			kind: "promo",
			costMinor: 150,
			mayIncludeCard: true,
			online: false,
		});
	});

	test("split.unpriced-listed: no candidate with a size gives no_size", () => {
		const result = offers(
			input({ rows: [row({ sizeQuantity: null, sizeUnit: null })] }),
		);
		expect(result.offers).toEqual([]);
		expect(result.noOffers).toEqual([
			{ productTypeId: MILK, storeId: "s-tesco", reason: "no_size" },
		]);
	});

	test("split.unpriced-listed: no fresh Price gives no_fresh_price", () => {
		const result = offers(input({ rows: [] }));
		expect(result.noOffers).toEqual([
			{ productTypeId: MILK, storeId: "s-tesco", reason: "no_fresh_price" },
		]);
	});

	test("split.card-price-if-held: a Card price is ignored when no card is held", () => {
		const rows = [
			row({ kind: "shelf", amountMinor: 145 }),
			row({ kind: "card", amountMinor: 125 }),
		];
		expect(offers(input({ rows })).offers[0]).toMatchObject({
			kind: "shelf",
			costMinor: 145,
		});
	});

	test("split.card-price-if-held: a Tesco Card price is used when the Shopper holds a Clubcard", () => {
		const rows = [
			row({ kind: "shelf", amountMinor: 145 }),
			row({ kind: "card", amountMinor: 125 }),
		];
		expect(
			offers(input({ rows, heldChains: new Set([TESCO]) })).offers[0],
		).toMatchObject({ kind: "card", costMinor: 125 });
	});

	test("split.card-price-if-held: a Sainsbury's Nectar price is ignored without a Nectar card, so the Shelf or Promo price is used", () => {
		const rows = [
			row({ chainId: SAINSBURYS, kind: "shelf", amountMinor: 160 }),
			row({ chainId: SAINSBURYS, kind: "promo", amountMinor: 150 }),
			row({ chainId: SAINSBURYS, kind: "card", amountMinor: 110 }),
		];
		const result = offers(
			input({
				rows,
				stores: [{ storeId: "s-sainsburys", chainId: SAINSBURYS }],
				heldChains: new Set([TESCO]),
			}),
		);
		expect(result.offers[0]).toMatchObject({ kind: "promo", costMinor: 150 });
	});

	test("price.in-store-wins: a fresh In-store price at the Store beats the Chain's Online price", () => {
		const rows = [
			row({ sourceKind: "online", amountMinor: 120 }),
			row({ sourceKind: "receipt", storeId: "s-tesco", amountMinor: 150 }),
			// A Receipt price at another Store of the Chain does not count here.
			row({ sourceKind: "receipt", storeId: "s-other", amountMinor: 90 }),
		];
		expect(offers(input({ rows })).offers[0]).toMatchObject({
			costMinor: 150,
			online: false,
		});
	});

	test('split.pinned-brand: with a pin on "ground coffee, 227 g" only Products of that brand are candidates', () => {
		const coffee = (over: Partial<OfferRow>) =>
			row({
				productTypeId: COFFEE,
				sizeQuantity: 227,
				sizeUnit: "g",
				...over,
			});
		const rows = [
			coffee({ productId: "c-own", brand: "Tesco", amountMinor: 250 }),
			coffee({ productId: "c-lav", brand: "Lavazza", amountMinor: 450 }),
		];
		const items = [{ productTypeId: COFFEE, quantity: 1 }];
		expect(offers(input({ items, rows })).offers[0]?.productId).toBe("c-own");
		expect(
			offers(input({ items, rows, pins: new Map([[COFFEE, "Lavazza"]]) }))
				.offers[0]?.productId,
		).toBe("c-lav");
	});

	test('split.pinned-brand: the pin matches "Lavazza " and "lavazza" after case and space folding', () => {
		expect(foldBrand("Lavazza ")).toBe(foldBrand("lavazza"));
		expect(foldBrand("Taylors  of Harrogate")).toBe("taylors of harrogate");
		const rows = [
			row({
				productTypeId: COFFEE,
				sizeQuantity: 227,
				sizeUnit: "g",
				brand: "Lavazza ",
			}),
		];
		const result = offers(
			input({
				items: [{ productTypeId: COFFEE, quantity: 1 }],
				rows,
				pins: new Map([[COFFEE, "lavazza"]]),
			}),
		);
		expect(result.offers).toHaveLength(1);
	});

	test("split.pinned-brand: a Store with no Product of the pinned brand gives pinned_brand_not_sold, not a cheaper brand", () => {
		const rows = [
			row({
				productTypeId: COFFEE,
				sizeQuantity: 227,
				sizeUnit: "g",
				brand: "Tesco",
				amountMinor: 250,
			}),
		];
		const result = offers(
			input({
				items: [{ productTypeId: COFFEE, quantity: 1 }],
				rows,
				pins: new Map([[COFFEE, "Lavazza"]]),
			}),
		);
		expect(result.offers).toEqual([]);
		expect(result.noOffers).toEqual([
			{
				productTypeId: COFFEE,
				storeId: "s-tesco",
				reason: "pinned_brand_not_sold",
			},
		]);
	});

	test("price.in-store-wins: a leaflet Price counts only when no other kind prices the Chain and type", () => {
		const leaflet = row({ sourceKind: "leaflet", amountMinor: 99 });
		expect(offers(input({ rows: [leaflet] })).offers[0]?.costMinor).toBe(99);
		expect(
			offers(input({ rows: [leaflet, row({ amountMinor: 145 })] })).offers[0]
				?.costMinor,
		).toBe(145);
	});
});

const TODAY = "2026-12-22";
const TRIP = "2026-12-24";
let database: SeededDatabase;
let milkType: string;
let tesco: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("split_offers_test");
	milkType = await typeId(database.db, "semi-skimmed-milk-2-pints");
	tesco = await chainId(database.db, "GB", "tesco");
	await makeStore(database.db, { chainId: tesco, name: "Tesco Offers Test" });
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

async function priceRow(opts: {
	code: string;
	sourceSlug: string;
	amountMinor: number;
	kind?: "shelf" | "promo" | "card";
	lastSeenOn: string;
	validTo?: string;
}): Promise<string> {
	const productId = await makeProduct(database.db, {
		chainId: tesco,
		code: opts.code,
		name: `Milk ${opts.code}`,
		typeId: milkType,
		size: [1136, "ml"],
	});
	const [src] = await database.db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, opts.sourceSlug));
	if (!src) throw new Error(`no Source ${opts.sourceSlug}`);
	await database.db.insert(price).values({
		productId,
		sourceId: src.id,
		kind: opts.kind ?? "shelf",
		amountMinor: opts.amountMinor,
		seenFrom: addDays(opts.lastSeenOn, -10),
		lastSeenOn: opts.lastSeenOn,
		validTo: opts.validTo ?? null,
	});
	return productId;
}

describe.skipIf(!testAdminUrl)("loadOfferRows", () => {
	const load = () =>
		loadOfferRows(database.db, {
			asOf: TODAY,
			validOn: TRIP,
			typeIds: [milkType],
			chainIds: [tesco],
		});

	test("split.fresh-prices-only: a Price past its source's freshness is not loaded", async () => {
		const fresh = await priceRow({
			code: "fresh",
			sourceSlug: "tesco-xapi",
			amountMinor: 145,
			lastSeenOn: TODAY,
		});
		// tesco-xapi keeps Prices fresh for 2 days.
		const stale = await priceRow({
			code: "stale",
			sourceSlug: "tesco-xapi",
			amountMinor: 99,
			lastSeenOn: addDays(TODAY, -5),
		});
		const ids = (await load()).map((r) => r.productId);
		expect(ids).toContain(fresh);
		expect(ids).not.toContain(stale);
	});

	test("split.fresh-prices-only: a Promo price that ends before the Trip date is not used for that Trip", async () => {
		const ending = await priceRow({
			code: "promo-ends",
			sourceSlug: "tesco-xapi",
			amountMinor: 89,
			kind: "promo",
			lastSeenOn: TODAY,
			validTo: addDays(TRIP, -1),
		});
		expect((await load()).map((r) => r.productId)).not.toContain(ending);
	});

	test("split.fresh-prices-only: a Promo valid on the Trip date is used", async () => {
		const valid = await priceRow({
			code: "promo-valid",
			sourceSlug: "tesco-xapi",
			amountMinor: 95,
			kind: "promo",
			lastSeenOn: TODAY,
			validTo: TRIP,
		});
		const rows = await load();
		expect(rows.find((r) => r.productId === valid)).toMatchObject({
			kind: "promo",
			amountMinor: 95,
			sourceKind: "online",
			sizeQuantity: 1136,
		});
	});
});
