/**
 * The comparison query on `price_status` (TEST_DATABASE_URL), with Prices
 * written straight into the tables.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	type PriceKind,
	price,
	product,
	productType,
	run,
	store,
} from "../db/schema.server";
import { chainIdBySlug, sourceIdBySlug } from "../db/seed.server";
import { getTypeComparison } from "./query.server";

let database: SeededDatabase;
beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("query_test");
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

const TODAY = "2026-12-21";
let typeCount = 0;

async function newType(
	unit: "g" | "ml" | "piece",
	bandMin: number,
	bandMax: number,
) {
	typeCount += 1;
	const [row] = await database.db
		.insert(productType)
		.values({
			slug: `test-type-${typeCount}`,
			nameEn: `test type ${typeCount}`,
			nameBg: `тест ${typeCount}`,
			unit,
			bandMin,
			bandMax,
			origin: "seed",
		})
		.returning();
	if (!row) throw new Error("no type");
	return row.id;
}

let codeCount = 0;
async function newProduct(
	country: "GB" | "BG",
	chainSlug: string,
	typeId: string,
	size: { quantity: number; unit: "g" | "ml" | "piece" } | null,
	name = "Test product",
) {
	codeCount += 1;
	const [row] = await database.db
		.insert(product)
		.values({
			chainId: await chainIdBySlug(database.db, country, chainSlug),
			code: `q-${codeCount}`,
			name,
			sizeQuantity: size?.quantity ?? null,
			sizeUnit: size?.unit ?? null,
			productTypeId: typeId,
			typeSource: "claude",
		})
		.returning();
	if (!row) throw new Error("no product");
	return row.id;
}

async function addPrice(opts: {
	productId: string;
	sourceSlug: string;
	amountMinor: number;
	kind?: PriceKind;
	storeId?: string | null;
	seenFrom?: string;
	lastSeenOn?: string | null;
	validFrom?: string | null;
	validTo?: string | null;
}) {
	await database.db.insert(price).values({
		productId: opts.productId,
		sourceId: await sourceIdBySlug(database.db, opts.sourceSlug),
		storeId: opts.storeId ?? null,
		kind: opts.kind ?? "shelf",
		amountMinor: opts.amountMinor,
		seenFrom: opts.seenFrom ?? "2026-12-01",
		lastSeenOn: opts.lastSeenOn === undefined ? TODAY : opts.lastSeenOn,
		validFrom: opts.validFrom ?? null,
		validTo: opts.validTo ?? null,
	});
}

async function okRun(sourceSlug: string, forDate: string) {
	await database.db.insert(run).values({
		sourceId: await sourceIdBySlug(database.db, sourceSlug),
		coverage: sourceSlug === "kzp-file" ? "snapshot" : "partial",
		forDate,
		outcome: "ok",
		finishedAt: new Date(`${forDate}T08:00:00Z`),
		pricesSeen: 1,
	});
}

async function newStore(
	chainSlug: string,
	name: string,
	settlementCode: string | null,
	country: "GB" | "BG",
) {
	const [row] = await database.db
		.insert(store)
		.values({
			chainId: await chainIdBySlug(database.db, country, chainSlug),
			name,
			externalKey: name,
			settlementCode,
			city: country === "GB" ? "London" : "София",
		})
		.returning();
	if (!row) throw new Error("no store");
	return row.id;
}

async function compare(
	typeId: string,
	country: "GB" | "BG",
	extra: { storeId?: string; date?: string } = {},
) {
	const result = await getTypeComparison(database.db, {
		typeId,
		country,
		date: extra.date ?? TODAY,
		...(extra.storeId ? { storeId: extra.storeId } : {}),
	});
	if (!result) throw new Error("no comparison");
	return result;
}

describe.skipIf(!testAdminUrl)("comparison", () => {
	test("fresh.stale-after-limit: a snapshot Price is fresh while its Source's latest ok Run is within freshness_days", async () => {
		const typeId = await newType("ml", 900, 1100);
		const sofia = await newStore(
			"kaufland",
			"Kaufland Sofia query",
			"68134",
			"BG",
		);
		const milk = await newProduct("BG", "kaufland", typeId, {
			quantity: 1000,
			unit: "ml",
		});
		await addPrice({
			productId: milk,
			sourceSlug: "kzp-file",
			amountMinor: 150,
			storeId: sofia,
			lastSeenOn: null,
		});
		await okRun("kzp-file", "2026-12-19");
		const fresh = await compare(typeId, "BG");
		expect(fresh.rows).toHaveLength(1);
		expect(fresh.rows[0]).toMatchObject({
			stale: false,
			inStore: true,
			online: false,
			seenOn: "2026-12-19",
		});
		const later = await compare(typeId, "BG", { date: "2026-12-22" });
		expect(later.rows).toHaveLength(0);
		expect(later.stale).toHaveLength(1);
		expect(later.stale[0]).toMatchObject({
			stale: true,
			best: false,
			staleReason: { kind: "no_good_run", days: 2 },
		});
		expect(fresh.rows[0]?.staleReason).toBeNull();
	});

	test("fresh.stale-after-limit: a partial Price is fresh while last_seen_on is within freshness_days", async () => {
		const typeId = await newType("ml", 500, 2500);
		const p = await newProduct("GB", "asda", typeId, {
			quantity: 1136,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "asda-algolia",
			amountMinor: 125,
			lastSeenOn: "2026-12-19",
		});
		expect((await compare(typeId, "GB")).rows).toHaveLength(1);
		const stale = await compare(typeId, "GB", { date: "2026-12-22" });
		expect(stale.rows).toHaveLength(0);
		expect(stale.stale[0]?.stale).toBe(true);
		// A partial Source may run fine and still miss this Product.
		expect(stale.stale[0]?.staleReason).toEqual({ kind: "not_seen", days: 2 });
	});

	test("outcome.no-stale-as-current: no stale Price is ever the picked Price", async () => {
		const typeId = await newType("ml", 500, 2500);
		const cheapStale = await newProduct("GB", "iceland", typeId, {
			quantity: 1136,
			unit: "ml",
		});
		const dearFresh = await newProduct("GB", "aldi", typeId, {
			quantity: 1136,
			unit: "ml",
		});
		await addPrice({
			productId: cheapStale,
			sourceSlug: "iceland-algolia",
			amountMinor: 50,
			lastSeenOn: "2026-12-10",
		});
		await addPrice({
			productId: dearFresh,
			sourceSlug: "aldi-search",
			amountMinor: 150,
		});
		const result = await compare(typeId, "GB");
		expect(result.rows.map((r) => r.product.id)).toEqual([dearFresh]);
		expect(result.rows.every((r) => !r.stale)).toBe(true);
		expect(result.stale.map((r) => r.product.id)).toEqual([cheapStale]);
	});

	test("a Promo price counts only on the dates its Source gives (promo has ended)", async () => {
		const typeId = await newType("ml", 500, 2500);
		const p = await newProduct("GB", "morrisons", typeId, {
			quantity: 1136,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "morrisons-ws",
			amountMinor: 140,
		});
		await addPrice({
			productId: p,
			sourceSlug: "morrisons-ws",
			amountMinor: 99,
			kind: "promo",
			validFrom: "2026-12-10",
			validTo: "2026-12-20",
		});
		expect((await compare(typeId, "GB")).rows[0]).toMatchObject({
			kind: "shelf",
			amountMinor: 140,
		});
		expect(
			(await compare(typeId, "GB", { date: "2026-12-20" })).rows[0],
		).toMatchObject({ kind: "promo", amountMinor: 99 });
	});

	test("price.receipt-is-in-store: a receipt Price seen within 14 days is a fresh In-store price at its Store", async () => {
		const typeId = await newType("ml", 500, 2500);
		const london = await newStore("tesco", "Tesco Express Holborn", null, "GB");
		const p = await newProduct("GB", "tesco", typeId, {
			quantity: 1136,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "receipts-gb",
			amountMinor: 145,
			storeId: london,
			lastSeenOn: "2026-12-08",
		});
		const result = await compare(typeId, "GB");
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0]).toMatchObject({
			inStore: true,
			online: false,
			stale: false,
			store: { id: london },
		});
		expect(
			(await compare(typeId, "GB", { date: "2026-12-23" })).rows,
		).toHaveLength(0);
	});

	test("price.in-store-wins: a fresh in_store Price at a Store beats a cheaper online one", async () => {
		const typeId = await newType("ml", 900, 1100);
		const sofia = await newStore(
			"kaufland",
			"Kaufland Sofia in-store",
			"68134",
			"BG",
		);
		const p = await newProduct("BG", "kaufland", typeId, {
			quantity: 1000,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "kzp-file",
			amountMinor: 180,
			storeId: sofia,
			lastSeenOn: null,
		});
		await addPrice({
			productId: p,
			sourceSlug: "glovo-kaufland",
			amountMinor: 120,
		});
		await okRun("kzp-file", TODAY);
		const result = await compare(typeId, "BG", { storeId: sofia });
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0]).toMatchObject({
			amountMinor: 180,
			inStore: true,
			online: false,
			source: { slug: "kzp-file", kind: "in_store" },
			store: { id: sofia },
		});
	});

	test("price.online-labelled: with no In-store price the Online price is used and labelled", async () => {
		const typeId = await newType("ml", 900, 1100);
		const sofia = await newStore(
			"kaufland",
			"Kaufland Sofia online only",
			"68134",
			"BG",
		);
		const p = await newProduct("BG", "kaufland", typeId, {
			quantity: 1000,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "glovo-kaufland",
			amountMinor: 120,
		});
		const result = await compare(typeId, "BG", { storeId: sofia });
		expect(result.rows[0]).toMatchObject({
			amountMinor: 120,
			online: true,
			inStore: false,
			store: null,
		});
	});

	test("collect.lidl-both-countries: a leaflet Price counts for a Chain only when no other kind has a fresh Price for the type", async () => {
		const typeId = await newType("ml", 500, 2500);
		const online = await newProduct(
			"GB",
			"lidl",
			typeId,
			{ quantity: 1136, unit: "ml" },
			"Milbona milk",
		);
		const leaflet = await newProduct(
			"GB",
			"lidl",
			typeId,
			{ quantity: 2272, unit: "ml" },
			"Leaflet milk",
		);
		await addPrice({
			productId: online,
			sourceSlug: "lidl-gb",
			amountMinor: 95,
			lastSeenOn: "2026-12-20",
		});
		await addPrice({
			productId: leaflet,
			sourceSlug: "lidl-gb-leaflet",
			amountMinor: 145,
			validFrom: "2026-12-18",
			validTo: "2026-12-30",
		});
		const both = await compare(typeId, "GB");
		expect(both.rows.map((r) => r.source.slug)).toEqual(["lidl-gb"]);
		const lidlGbStale = await compare(typeId, "GB", { date: "2026-12-24" });
		expect(lidlGbStale.rows.map((r) => r.source.slug)).toEqual([
			"lidl-gb-leaflet",
		]);
		expect(lidlGbStale.rows[0]?.stale).toBe(false);
		const leafletOver = await compare(typeId, "GB", { date: "2026-12-31" });
		expect(leafletOver.rows).toHaveLength(0);
	});

	test("price.card-needs-card: the Card price is shown beside the Shelf price and needs the Chain's card", async () => {
		const typeId = await newType("ml", 500, 2500);
		const p = await newProduct("GB", "tesco", typeId, {
			quantity: 2272,
			unit: "ml",
		});
		await addPrice({
			productId: p,
			sourceSlug: "tesco-xapi",
			amountMinor: 165,
		});
		await addPrice({
			productId: p,
			sourceSlug: "tesco-xapi",
			amountMinor: 145,
			kind: "card",
		});
		const [row] = (await compare(typeId, "GB")).rows;
		expect(row).toMatchObject({
			kind: "shelf",
			amountMinor: 165,
			needsCard: false,
			online: true,
			chain: { loyaltyCardName: "Clubcard" },
			card: { kind: "card", amountMinor: 145 },
		});
	});

	test("price.size-band: a 1 pint and a 4 pint bottle in the band are ranked by price per litre; outside the band is apart", async () => {
		const typeId = await newType("ml", 500, 2500);
		const pint = await newProduct(
			"GB",
			"sainsburys",
			typeId,
			{ quantity: 568, unit: "ml" },
			"1 pint",
		);
		const fourPints = await newProduct(
			"GB",
			"sainsburys",
			typeId,
			{ quantity: 2272, unit: "ml" },
			"4 pints",
		);
		const sixPints = await newProduct(
			"GB",
			"sainsburys",
			typeId,
			{ quantity: 3408, unit: "ml" },
			"6 pints",
		);
		const noSize = await newProduct(
			"GB",
			"sainsburys",
			typeId,
			null,
			"milk, size unknown",
		);
		await addPrice({
			productId: pint,
			sourceSlug: "sainsburys-api",
			amountMinor: 75,
		});
		await addPrice({
			productId: fourPints,
			sourceSlug: "sainsburys-api",
			amountMinor: 165,
		});
		await addPrice({
			productId: sixPints,
			sourceSlug: "sainsburys-api",
			amountMinor: 200,
		});
		await addPrice({
			productId: noSize,
			sourceSlug: "sainsburys-api",
			amountMinor: 10,
		});
		const result = await compare(typeId, "GB");
		expect(result.rows.map((r) => r.product.id)).toEqual([fourPints, pint]);
		expect(result.rows[0]).toMatchObject({
			unitPriceMinor: 72.62,
			unitLabel: "per L",
			best: true,
		});
		expect(result.rows[1]).toMatchObject({
			unitPriceMinor: 132.04,
			best: false,
		});
		expect(result.outsideBand.map((r) => r.product.id).sort()).toEqual(
			[noSize, sixPints].sort(),
		);
		expect(
			result.outsideBand.find((r) => r.product.id === noSize)?.unitPriceMinor,
		).toBeNull();
	});

	test("an unknown type gives null", async () => {
		expect(
			await getTypeComparison(database.db, {
				typeId: "00000000-0000-4000-8000-000000000099",
				country: "GB",
			}),
		).toBeNull();
	});
});
