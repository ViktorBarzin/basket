/**
 * waitrose-content against one saved `productcontent/search/-1` answer for
 * "mature cheddar" (fixtures/search-mature-cheddar.json, captured 2026-12-21
 * through the local sidecar). No live request: the fixture transport answers.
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
	ActiveType,
	HttpRequest,
	Observation,
} from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import { waitroseContent } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");
const saved = readFileSync(
	join(FIXTURES, "search-mature-cheddar.json"),
	"utf8",
);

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
	for await (const o of waitroseContent.collect({
		...parserContext(),
		http,
		settings: waitroseContent.settings.parse({}),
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
	key: (req) => waitroseContent.fixtureKey(req),
});

function answer(body: string): TransportFn {
	return async () => ({
		status: 200,
		headers: { "content-type": "application/json" },
		body: new TextEncoder().encode(body),
	});
}

function prices(out: Observation[], code: string): [string, number][] {
	return out
		.filter((o) => o.product.code === code)
		.map((o): [string, number] => [o.kind, o.amountMinor])
		.sort();
}

describe("waitrose-content", () => {
	test("collect.uk-daily: waitrose-content searches each active type with Bearer unauthenticated", async () => {
		const seen: HttpRequest[] = [];
		const { stats } = await collect(async (req, signal) => {
			seen.push(req);
			return fixtures(req, signal);
		});
		expect(stats.requests).toBe(1);
		const [req] = seen;
		expect(req?.url).toBe(
			"https://www.waitrose.com/api/content-prod/v2/cms/publish/productcontent/search/-1?clientType=WEB_APP",
		);
		expect(req?.method).toBe("POST");
		expect(req?.headers?.authorization).toBe("Bearer unauthenticated");
		expect(JSON.parse(req?.body ?? "{}")).toEqual({
			customerSearchRequest: {
				queryParams: {
					searchTerm: "mature cheddar",
					start: 0,
					size: 48,
					sortBy: "RELEVANCE",
				},
			},
		});
	});

	test("collect.uk-daily: waitrose-content with Shelf and Promo prices", async () => {
		const { out, skipped } = await collect(fixtures);
		expect(skipped).toEqual([]);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(48);
		const [essential] = out.filter((o) => o.product.code === "779803");
		expect(essential?.product).toMatchObject({
			name: "Essential Extra Mature Cheddar Cheese Strength 6 Large",
			sizeText: "750g",
			brand: "Waitrose Ltd",
		});
		expect(essential?.storeKey).toBeNull();
		expect(prices(out, "779803")).toEqual([["shelf", 450]]);
		// "20% Off" until 2026-12-29: Promo price plus the Shelf price.
		expect(prices(out, "002463")).toEqual([
			["promo", 464],
			["shelf", 580],
		]);
		const promo = out.find(
			(o) => o.product.code === "002463" && o.kind === "promo",
		);
		expect(promo?.validTo).toBe("2026-12-29");
		// A meal deal has no single-item price: Shelf price only.
		expect(prices(out, "448004")).toEqual([["shelf", 330]]);
	});

	test("price.card-needs-card: waitrose-content leaves out a myWaitrose-only offer", async () => {
		const page = JSON.parse(saved) as {
			componentsAndProducts: {
				searchProduct?: {
					lineNumber: string;
					promotions: { myWaitrosePromotion: boolean }[];
				};
			}[];
		};
		for (const c of page.componentsAndProducts)
			if (c.searchProduct?.lineNumber === "002463")
				for (const p of c.searchProduct.promotions)
					p.myWaitrosePromotion = true;
		const { out } = await collect(async () => ({
			status: 200,
			headers: {},
			body: new TextEncoder().encode(JSON.stringify(page)),
		}));
		expect(prices(out, "002463")).toEqual([["shelf", 580]]);
	});

	test("collect.uk-daily: waitrose-content skips and counts a search that answers 404, and goes on", async () => {
		const { out, skipped } = await collect(fixtures, [
			{ ...cheddar, slug: "baked-beans-415g", searchTermsEn: ["baked beans"] },
			cheddar,
		]);
		expect(skipped).toEqual(['search "baked beans" answered 404']);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(48);
	});

	test("product.photo: waitrose-content gives each Product the medium photo of productImageUrls", async () => {
		const { out } = await collect(fixtures);
		const [essential] = out.filter((o) => o.product.code === "779803");
		expect(essential?.product.imageUrl).toBe(
			"https://ecom-su-static-prod.wtrecom.com/images/products/3/LN_779803_BP_3.jpg",
		);
		expect(out.length).toBeGreaterThan(0);
		for (const o of out) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: waitrose-content falls back to another size and keeps the prices of a Product with no usable photo", async () => {
		const page = JSON.parse(saved) as {
			componentsAndProducts: {
				searchProduct?: { lineNumber: string; productImageUrls?: unknown };
			}[];
		};
		const set = (lineNumber: string, value: unknown) => {
			const p = page.componentsAndProducts.find(
				(c) => c.searchProduct?.lineNumber === lineNumber,
			)?.searchProduct;
			if (!p) throw new Error(`no product ${lineNumber}`);
			if (value === undefined) delete p.productImageUrls;
			else p.productImageUrls = value;
		};
		set("779803", {
			small:
				"https://ecom-su-static-prod.wtrecom.com/images/products/9/LN_779803_BP_9.jpg",
			large:
				"https://ecom-su-static-prod.wtrecom.com/images/products/11/LN_779803_BP_11.jpg",
		});
		set("624369", undefined);
		set("835778", "not an object");
		set("002463", { medium: "http://example.com/x.jpg" });
		const { out, skipped } = await collect(answer(JSON.stringify(page)));
		expect(skipped).toEqual([]);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(48);
		const [essential] = out.filter((o) => o.product.code === "779803");
		expect(essential?.product.imageUrl).toBe(
			"https://ecom-su-static-prod.wtrecom.com/images/products/11/LN_779803_BP_11.jpg",
		);
		for (const code of ["624369", "835778", "002463"]) {
			const [first] = out.filter((o) => o.product.code === code);
			expect(first?.kind).toBe("shelf");
			expect(first?.product.imageUrl).toBeUndefined();
		}
		expect(prices(out, "002463")).toEqual([
			["promo", 464],
			["shelf", 580],
		]);
	});

	test("waitrose-content fails the run on an answer with no product list", async () => {
		await expect(
			collect(async () => ({
				status: 200,
				headers: {},
				body: new TextEncoder().encode('{"message":"bad request"}'),
			})),
		).rejects.toThrow();
	});

	test("waitrose-content runs over the sidecar with partial coverage", () => {
		expect(waitroseContent.transport).toBe("impersonate");
		expect(waitroseContent.coverage).toBe("partial");
	});
});
