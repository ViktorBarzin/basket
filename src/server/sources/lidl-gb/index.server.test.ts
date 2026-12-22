/**
 * lidl-gb against the saved search answer in fixtures/search-milk.json
 * (research R6). No live request: the fixture transport answers.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { photoUrl } from "#/lib/photo";
import { memoryArchive } from "#/server/collect/archive.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import type {
	HttpRequest,
	Observation,
	SourceAdapter,
} from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import { lidlGb } from "./index.server";
import { parseLidlItem } from "./parse.server";

const FIXTURES = join(import.meta.dir, "fixtures");
const listing = JSON.parse(
	readFileSync(join(FIXTURES, "search-milk.json"), "utf8"),
) as { numFound: number; items: Record<string, unknown>[] };

async function collect<S>(
	adapter: SourceAdapter<S>,
	settings: S,
	transport: TransportFn,
) {
	const http = createSourceHttp({
		transport,
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const skipped: string[] = [];
	const out: Observation[] = [];
	for await (const o of adapter.collect({
		...parserContext(),
		http,
		settings,
		forDate: "2026-12-21",
		activeTypes: [],
		archive: memoryArchive(),
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		out.push(o);
	return { out, skipped, stats: http.stats() };
}

const fixtures = fixtureTransport({
	dir: FIXTURES,
	key: (req) => lidlGb.fixtureKey(req),
});

function byCode(out: Observation[], code: string): Observation[] {
	return out.filter((o) => o.product.code === code);
}

function item(productId: number): Record<string, unknown> {
	const found = listing.items.find(
		(i) =>
			(i.gridbox as { data: { productId: number } }).data.productId ===
			productId,
	);
	if (!found) throw new Error(`no item ${productId}`);
	return structuredClone(found);
}

function data(i: Record<string, unknown>): Record<string, unknown> {
	return (i.gridbox as { data: Record<string, unknown> }).data;
}

describe("lidl-gb", () => {
	test("collect.lidl-both-countries: lidl-gb lists the Food & Drink category through the probe's headers", async () => {
		const seen: HttpRequest[] = [];
		const { stats } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			async (req, signal) => {
				seen.push(req);
				return fixtures(req, signal);
			},
		);
		expect(stats.requests).toBe(1);
		const [req] = seen;
		if (!req) throw new Error("no request");
		const url = new URL(req.url);
		expect(url.origin + url.pathname).toBe(
			"https://www.lidl.co.uk/q/api/search",
		);
		expect(Object.fromEntries(url.searchParams)).toEqual({
			assortment: "GB",
			locale: "en_GB",
			version: "v2.0.0",
			"category.id": "10068374",
			offset: "0",
			fetchsize: "1000",
		});
		expect(req.headers?.accept).toBe("application/json, text/plain, */*");
		expect(req.headers?.referer).toBe("https://www.lidl.co.uk/");
	});

	test("collect.lidl-both-countries: lidl-gb maps productId, fullTitle, brand.name and price.packaging.text", async () => {
		const { out } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			fixtures,
		);
		const [cream] = byCode(out, "11384528");
		expect(cream?.product).toMatchObject({
			code: "11384528",
			name: "DELUXE Extra Thick Brandy Cream",
			brand: "DELUXE",
			sizeText: "250 ml",
		});
		expect(cream?.product.raw).toMatchObject({ ians: expect.any(Array) });
		expect(cream?.storeKey).toBeNull();
		expect(cream?.kind).toBe("shelf");
		expect(cream?.amountMinor).toBe(179);
		// Every item with a price gives at least one observation.
		expect(new Set(out.map((o) => o.product.code)).size).toBe(16);
	});

	test("product.photo: lidl-gb gives each Product the image Lidl's own tile shows", async () => {
		const { out } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			fixtures,
		);
		const [cream] = byCode(out, "11384528");
		expect(cream?.product.imageUrl).toBe(
			"https://www.lidl.co.uk/assets/gcpd209dd9c82ee4d08be80000667518f28.png",
		);
		const [balls] = byCode(out, "10054858");
		expect(balls?.product.imageUrl).toStartWith(
			"https://imgproxy-retcat.assets.schwarz/",
		);
		expect(out.length).toBeGreaterThan(0);
		for (const o of out) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: lidl-gb falls back to imageList and keeps the prices of an item with no usable photo", () => {
		const fallback = item(11384528);
		data(fallback).image = null;
		data(fallback).imageList = ["https://www.lidl.co.uk/assets/other.png"];
		const read = parseLidlItem(fallback, { timeZone: "Europe/London" });
		if (read.kind !== "ok") throw new Error(`not read: ${read.kind}`);
		expect(read.observations[0]?.product.imageUrl).toBe(
			"https://www.lidl.co.uk/assets/other.png",
		);

		const none = item(11384528);
		data(none).image = { url: "broken" };
		data(none).imageList = "broken";
		const noneRead = parseLidlItem(none, { timeZone: "Europe/London" });
		if (noneRead.kind !== "ok") throw new Error(`not read: ${noneRead.kind}`);
		expect(noneRead.observations.map((o) => [o.kind, o.amountMinor])).toEqual([
			["shelf", 179],
		]);
		expect(noneRead.observations[0]?.product.imageUrl).toBeUndefined();

		const plain = item(11384528);
		data(plain).image = "http://www.lidl.co.uk/assets/x.png";
		delete data(plain).imageList;
		const plainRead = parseLidlItem(plain, { timeZone: "Europe/London" });
		if (plainRead.kind !== "ok") throw new Error(`not read: ${plainRead.kind}`);
		expect(plainRead.observations[0]?.product.imageUrl).toBeUndefined();
	});

	test("collect.lidl-both-countries: lidl-gb gives a Promo price plus a Shelf price when oldPrice is higher", () => {
		const promo = item(11384528);
		(data(promo).price as Record<string, unknown>).oldPrice = 2.49;
		const out = parseLidlItem(promo, { timeZone: "Europe/London" });
		expect(out.kind).toBe("ok");
		if (out.kind !== "ok") return;
		expect(out.observations.map((o) => [o.kind, o.amountMinor]).sort()).toEqual(
			[
				["promo", 179],
				["shelf", 249],
			],
		);
	});

	test("collect.lidl-both-countries: lidl-gb gives a Promo price plus a Shelf price when discount.deletedPrice is higher", () => {
		const promo = item(11388788);
		(data(promo).price as Record<string, unknown>).discount = {
			deletedPrice: 4.99,
		};
		const out = parseLidlItem(promo, { timeZone: "Europe/London" });
		if (out.kind !== "ok") throw new Error(out.kind);
		expect(out.observations.map((o) => [o.kind, o.amountMinor]).sort()).toEqual(
			[
				["promo", 399],
				["shelf", 499],
			],
		);
	});

	test("collect.lidl-both-countries: lidl-gb reads the Lidl Plus price as a Card price", async () => {
		const { out } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			fixtures,
		);
		const coffee = byCode(out, "11005706");
		expect(coffee.map((o) => [o.kind, o.amountMinor]).sort()).toEqual([
			["card", 619],
			["shelf", 649],
		]);
		const card = coffee.find((o) => o.kind === "card");
		expect(card?.validFrom).toBe("2026-12-04");
		expect(card?.validTo).toBe("2026-12-23");
		// A Lidl Plus only item: the Card price, and the Shelf price from its "Regular price" text.
		const croissants = byCode(out, "11000797");
		expect(croissants.map((o) => [o.kind, o.amountMinor]).sort()).toEqual([
			["card", 115],
			["shelf", 145],
		]);
	});

	test("collect.lidl-both-countries: lidl-gb dates come from regionsPrices currentPrice, else storeStartDate and storeEndDate, as Europe/London dates", async () => {
		const { out } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			fixtures,
		);
		const [cream] = byCode(out, "11384528");
		expect(cream?.validFrom).toBe("2026-12-20");
		expect(cream?.validTo).toBe("2026-12-31");
		// storeStartDate 1791068400 is 2026-10-04 00:00 in London (BST), and
		// storeEndDate 1798761599 is 2026-12-31 23:59:59.
		const [balls] = byCode(out, "10054858");
		expect(balls?.validFrom).toBe("2026-10-04");
		expect(balls?.validTo).toBe("2026-12-31");
		const [postBox] = byCode(out, "11317099");
		expect(postBox?.validFrom).toBe("2026-10-30");
		expect(postBox?.validTo).toBe("2026-12-31");
		// Only storeEndDate: no start date.
		const [chips] = byCode(out, "10055452");
		expect(chips?.validFrom).toBeUndefined();
		expect(chips?.validTo).toBe("2026-12-31");
	});

	test("collect.lidl-both-countries: lidl-gb skips and counts an item with no price", async () => {
		const page = structuredClone(listing);
		const noPrice = item(10054858);
		const d = data(noPrice);
		(d.price as Record<string, unknown>).price = null;
		d.lidlPlus = [];
		d.regionsPrices = {};
		page.items = [noPrice, item(11384528)];
		const { out, skipped } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			async () => ({
				status: 200,
				headers: {},
				body: new TextEncoder().encode(JSON.stringify(page)),
			}),
		);
		expect(skipped).toHaveLength(1);
		expect(out.map((o) => o.product.code)).toEqual(["11384528"]);
	});

	test("collect.lidl-both-countries: lidl-gb pages until offset >= numFound", async () => {
		const offsets: string[] = [];
		const { stats } = await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			async (req) => {
				const offset = new URL(req.url).searchParams.get("offset") ?? "";
				offsets.push(offset);
				const page = { ...structuredClone(listing), numFound: 1500 };
				return {
					status: 200,
					headers: {},
					body: new TextEncoder().encode(JSON.stringify(page)),
				};
			},
		);
		expect(offsets).toEqual(["0", "1000"]);
		expect(stats.requests).toBe(2);
	});

	test("collect.lidl-both-countries: lidl-gb sends at most 5 requests", async () => {
		const offsets: string[] = [];
		await collect(
			lidlGb,
			lidlGb.settings.parse({ categoryId: "10068374" }),
			async (req) => {
				offsets.push(new URL(req.url).searchParams.get("offset") ?? "");
				const page = { ...structuredClone(listing), numFound: 90_000 };
				return {
					status: 200,
					headers: {},
					body: new TextEncoder().encode(JSON.stringify(page)),
				};
			},
		);
		expect(offsets).toEqual(["0", "1000", "2000", "3000", "4000"]);
	});

	test("collect.lidl-both-countries: lidl-gb fails the run on an answer that is not a listing", async () => {
		await expect(
			collect(
				lidlGb,
				lidlGb.settings.parse({ categoryId: "10068374" }),
				async () => ({
					status: 200,
					headers: {},
					body: new TextEncoder().encode('{"error":"nope"}'),
				}),
			),
		).rejects.toThrow();
	});

	test("collect.one-attempt-per-run: lidl-gb stops at a 401", async () => {
		const { SourceBlocked } = await import("#/server/collect/errors.server");
		let calls = 0;
		await expect(
			collect(
				lidlGb,
				lidlGb.settings.parse({ categoryId: "10068374" }),
				async () => {
					calls += 1;
					return { status: 401, headers: {}, body: new Uint8Array() };
				},
			),
		).rejects.toBeInstanceOf(SourceBlocked);
		expect(calls).toBe(1);
	});

	test("lidl-gb settings default to the Food & Drink category", () => {
		expect(lidlGb.settings.parse({})).toEqual({ categoryId: "10068374" });
		expect(lidlGb.transport).toBe("impersonate");
		expect(lidlGb.coverage).toBe("partial");
	});
});
