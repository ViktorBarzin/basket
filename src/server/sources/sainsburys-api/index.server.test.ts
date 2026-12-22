/**
 * sainsburys-api against a synthetic search answer (fixtures/README.md: the
 * one live probe on 2026-12-21 got Akamai's 403, so nothing was captured).
 * No live request: the fixture transport answers.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { photoUrl } from "#/lib/photo";
import { memoryArchive } from "#/server/collect/archive.server";
import { SourceBlocked } from "#/server/collect/errors.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import type {
	ActiveType,
	HttpRequest,
	Observation,
} from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import { sainsburysApi } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");

const cheddar: ActiveType = {
	id: "id-cheddar",
	slug: "mature-cheddar-400g",
	nameEn: "mature cheddar, 400 g",
	nameBg: "",
	unit: "g",
	bandMin: 300,
	bandMax: 500,
	searchTermsEn: ["mature cheddar"],
	searchTermsBg: [],
};

async function collect(transport: TransportFn, activeTypes = [cheddar]) {
	const http = createSourceHttp({
		transport,
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const out: Observation[] = [];
	const skipped: string[] = [];
	for await (const o of sainsburysApi.collect({
		...parserContext(),
		http,
		settings: sainsburysApi.settings.parse({}),
		forDate: "2026-12-21",
		activeTypes,
		archive: memoryArchive(),
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		out.push(o);
	return { out, skipped, stats: http.stats() };
}

const fixtures = fixtureTransport({
	dir: FIXTURES,
	key: (req) => sainsburysApi.fixtureKey(req),
});

function prices(out: Observation[], code: string): [string, number][] {
	return out
		.filter((o) => o.product.code === code)
		.map((o): [string, number] => [o.kind, o.amountMinor])
		.sort();
}

describe("sainsburys-api", () => {
	test("collect.uk-daily: sainsburys-api searches each active type by keyword", async () => {
		const seen: HttpRequest[] = [];
		await collect(async (req, signal) => {
			seen.push(req);
			return fixtures(req, signal);
		});
		expect(seen.map((r) => r.url)).toEqual([
			"https://www.sainsburys.co.uk/groceries-api/gol-services/product/v1/product?filter[keyword]=mature%20cheddar",
		]);
		expect(seen[0]?.headers?.accept).toBe("application/json");
	});

	test("collect.uk-daily: sainsburys-api with Shelf, Promo and Nectar Card prices", async () => {
		const { out, skipped } = await collect(fixtures);
		expect(skipped).toEqual([]);
		expect(prices(out, "1234561")).toEqual([["shelf", 320]]);
		expect(
			out.find((o) => o.product.code === "1234561")?.product,
		).toMatchObject({
			name: "Sainsbury's Mature Cheddar 400g",
			brand: "Sainsbury's",
		});
		expect(prices(out, "1234563")).toEqual([
			["promo", 300],
			["shelf", 425],
		]);
		const promo = out.find(
			(o) => o.product.code === "1234563" && o.kind === "promo",
		);
		expect(promo?.validFrom).toBe("2026-12-15");
		expect(promo?.validTo).toBe("2027-01-04");
	});

	test("price.card-needs-card: sainsburys-api a Nectar Price is a Card price", async () => {
		const { out } = await collect(fixtures);
		expect(prices(out, "1234562")).toEqual([
			["card", 375],
			["shelf", 545],
		]);
		// A multi-buy Nectar offer has no single-item price.
		expect(prices(out, "1234564")).toEqual([["shelf", 270]]);
	});

	test("collect.one-attempt-per-run: sainsburys-api stops at Akamai's 403, as the 2026-12-21 probe got", async () => {
		let calls = 0;
		await expect(
			collect(async () => {
				calls += 1;
				return {
					status: 403,
					headers: { "content-type": "text/html" },
					body: new TextEncoder().encode("<H1>Access Denied</H1>"),
				};
			}),
		).rejects.toBeInstanceOf(SourceBlocked);
		expect(calls).toBe(1);
	});

	test("collect.uk-daily: sainsburys-api skips and counts a search that answers 404, and goes on", async () => {
		const { out, skipped } = await collect(fixtures, [
			{ ...cheddar, slug: "baked-beans-415g", searchTermsEn: ["baked beans"] },
			cheddar,
		]);
		expect(skipped).toEqual(['search "baked beans" answered 404']);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(4);
	});

	test("product.photo: sainsburys-api picks the 300 px size, else plp_image, else image, and no photo when none is given", async () => {
		const { out } = await collect(fixtures);
		const photo = (code: string) =>
			out.find((o) => o.product.code === code)?.product.imageUrl;
		expect(photo("1234561")).toBe(
			"https://assets.sainsburys-groceries.co.uk/gol/1234561/1/300x300.jpg",
		);
		expect(photo("1234562")).toBe(
			"https://www.sainsburys.co.uk/wcsstore/ExtendedSitesCatalogAssetStore/images/catalog/productImages/54/5000295145054/5000295145054_L.jpeg",
		);
		expect(photo("1234563")).toBe(
			"https://assets.sainsburys-groceries.co.uk/gol/1234563/image.jpg",
		);
		expect(photo("1234564")).toBeUndefined();
		for (const o of out)
			if (o.product.imageUrl !== undefined)
				expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl);
	});

	test("product.photo: sainsburys-api keeps the prices of a Product whose photo fields are broken or not https", async () => {
		const page = JSON.parse(
			readFileSync(join(FIXTURES, "search-mature-cheddar.json"), "utf8"),
		) as { products: Record<string, unknown>[] };
		const [first, second] = page.products;
		if (!first || !second) throw new Error("fixture has too few products");
		first.assets = "broken";
		first.image = 42;
		first.image_thumbnail = "http://assets.sainsburys-groceries.co.uk/x.jpg";
		second.image = null;
		second.image_thumbnail = null;
		const { out, skipped } = await collect(async () => ({
			status: 200,
			headers: { "content-type": "application/json" },
			body: new TextEncoder().encode(JSON.stringify(page)),
		}));
		expect(skipped).toEqual([]);
		expect(prices(out, "1234561")).toEqual([["shelf", 320]]);
		expect(prices(out, "1234562")).toEqual([
			["card", 375],
			["shelf", 545],
		]);
		for (const code of ["1234561", "1234562"])
			expect(
				out.find((o) => o.product.code === code)?.product.imageUrl,
			).toBeUndefined();
	});

	test("sainsburys-api runs over the sidecar with partial coverage", () => {
		expect(sainsburysApi.transport).toBe("impersonate");
		expect(sainsburysApi.coverage).toBe("partial");
	});
});
