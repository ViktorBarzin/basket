/**
 * sainsburys-cdp against its saved search page (fixtures/search-milk.html,
 * one page load through chrome-service on 2026-12-29) and a fake page
 * driver in place of chrome-service. No test sends a live request.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { eq } from "drizzle-orm";

import { photoUrl } from "#/lib/photo";
import { memoryArchive } from "#/server/collect/archive.server";
import { ParseError, SourceBlocked } from "#/server/collect/errors.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import { runSource } from "#/server/collect/run.server";
import { price, product } from "#/server/db/schema.server";
import type { PageDriver } from "#/server/sources/browser.server";
import type {
	ActiveType,
	HttpResponse,
	Observation,
} from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { createSainsburysCdp, sainsburysCdp, searchUrl } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");

const milk: ActiveType = {
	id: "00000000-0000-0000-0000-000000000001",
	slug: "semi-skimmed-milk-2-pints",
	nameEn: "Semi-skimmed milk, 2 pints",
	nameBg: "",
	unit: "ml",
	bandMin: 500,
	bandMax: 2500,
	searchTermsEn: ["milk"],
	searchTermsBg: [],
};

const fixtures = fixtureTransport({
	dir: FIXTURES,
	key: (req) => sainsburysCdp.fixtureKey(req),
});

async function collect(transport: TransportFn, activeTypes = [milk]) {
	const http = createSourceHttp({
		transport,
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const out: Observation[] = [];
	const skipped: string[] = [];
	for await (const o of sainsburysCdp.collect({
		...parserContext(),
		http,
		settings: sainsburysCdp.settings.parse({}),
		forDate: "2026-12-29",
		activeTypes,
		archive: memoryArchive(),
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		out.push(o);
	return { out, skipped, stats: http.stats() };
}

function prices(out: Observation[], code: string): [string, number][] {
	return out
		.filter((o) => o.product.code === code)
		.map((o): [string, number] => [o.kind, o.amountMinor])
		.sort();
}

function html(text: string): HttpResponse {
	return {
		status: 200,
		headers: { "content-type": "text/html; charset=utf-8" },
		body: new TextEncoder().encode(text),
	};
}

/** A page whose flight payload is `rows`, split over two script tags. */
function pageOf(rows: string): HttpResponse {
	const half = Math.floor(rows.length / 2);
	const push = (chunk: string) =>
		`<script>self.__next_f.push(${JSON.stringify([1, chunk])})</script>`;
	return html(
		`<html><body><script>(self.__next_f=self.__next_f||[]).push([0])</script>${push(rows.slice(0, half))}${push(rows.slice(half))}</body></html>`,
	);
}

/** One product record in the shape the page carries. */
function record(uid: string, extra: Record<string, unknown> = {}) {
	return {
		product_uid: uid,
		name: `Product ${uid}`,
		retail_price: { price: 2, measure: "" },
		unit_price: { price: 1, measure: "ltr", measure_amount: 1 },
		promotions: [],
		...extra,
	};
}

describe("sainsburys-cdp", () => {
	test("collect.uk-daily: sainsburys-cdp loads one search page per active type, each term once", async () => {
		const urls: string[] = [];
		await collect(
			async (req, signal) => {
				urls.push(req.url);
				return fixtures(req, signal);
			},
			[milk, { ...milk, id: "id-2", searchTermsEn: ["Milk"] }],
		);
		expect(urls).toEqual([
			"https://www.sainsburys.co.uk/groceries/search?searchTerm=milk",
		]);
	});

	test("collect.uk-daily: sainsburys-cdp reads every product of the page's payload with its Shelf price", async () => {
		const { out, skipped } = await collect(fixtures);
		expect(skipped).toEqual([]);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(55);
		expect(prices(out, "357937")).toEqual([["shelf", 175]]);
		const semi = out.find((o) => o.product.code === "357937")?.product;
		expect(semi).toMatchObject({
			name: "Sainsbury's British Semi Skimmed Milk 2.27L (4 pint)",
			raw: {
				productUid: "357937",
				unitPrice: { price: 0.77, measure: "ltr" },
			},
		});
	});

	test("price.card-needs-card: sainsburys-cdp reads a Nectar price as a Card price under the Shelf price", async () => {
		const { out } = await collect(fixtures);
		// "Save 25% with Nectar": the page's price is the Nectar price, the
		// promotion's original_price the price without a card.
		expect(prices(out, "8105537")).toEqual([
			["card", 138],
			["shelf", 185],
		]);
		const card = out.find(
			(o) => o.product.code === "8105537" && o.kind === "card",
		);
		expect(card?.validFrom).toBe("2026-12-09");
		expect(card?.validTo).toBe("2026-12-31");
		// "Buy 1 for 1.4" with Nectar.
		expect(prices(out, "3216590")).toEqual([
			["card", 140],
			["shelf", 175],
		]);
		// "Buy any 2 for £4.00 with Nectar" has no single-item price.
		expect(prices(out, "3216620")).toEqual([["shelf", 285]]);
	});

	test("collect.uk-daily: sainsburys-cdp reads a cut price open to everyone as a Promo price", async () => {
		const page = pageOf(
			`5:${JSON.stringify({
				products: [
					record("111", {
						retail_price: { price: 1.5 },
						promotions: [
							{
								strap_line: "Was £2.00, now £1.50",
								original_price: 2,
								is_nectar: false,
								start_date: "2026-12-20T00:00:00Z",
								end_date: "2027-01-05T00:00:00Z",
							},
						],
					}),
				],
			})}\n`,
		);
		const { out } = await collect(async () => page);
		expect(prices(out, "111")).toEqual([
			["promo", 150],
			["shelf", 200],
		]);
	});

	test("collect.uk-daily: sainsburys-cdp reads the payload past a text row that holds newlines", async () => {
		const text = "line one\n6:not a row\nline three ünïcode";
		const bytes = new TextEncoder().encode(text).length;
		const page = pageOf(
			`2:T${bytes.toString(16)},${text}7:${JSON.stringify({ products: [record("222")] })}\n`,
		);
		const { out, skipped } = await collect(async () => page);
		expect(skipped).toEqual([]);
		expect(prices(out, "222")).toEqual([["shelf", 200]]);
	});

	test("product.photo: sainsburys-cdp gives each Product the photo the page names", async () => {
		const { out } = await collect(fixtures);
		expect(out.find((o) => o.product.code === "357937")?.product.imageUrl).toBe(
			"https://assets.sainsburys-groceries.co.uk/gol/357937/image.jpg",
		);
		for (const o of out)
			if (o.product.imageUrl !== undefined)
				expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl);
	});

	test("collect.uk-daily: sainsburys-cdp ends the run on a page with no product list", async () => {
		await expect(
			collect(async () => html("<html><body>Please wait</body></html>")),
		).rejects.toBeInstanceOf(ParseError);
		await expect(
			collect(async () => pageOf(`1:{"page":"search"}\n`)),
		).rejects.toBeInstanceOf(ParseError);
	});

	test("collect.one-attempt-per-run: sainsburys-cdp stops at Akamai's 403", async () => {
		let calls = 0;
		await expect(
			collect(async () => {
				calls += 1;
				return {
					status: 403,
					headers: { "content-type": "text/html" },
					body: new TextEncoder().encode("<H1>Access Denied</H1>"),
				};
			}, [milk, { ...milk, id: "id-2", searchTermsEn: ["butter"] }]),
		).rejects.toBeInstanceOf(SourceBlocked);
		expect(calls).toBe(1);
	});

	test("sainsburys-cdp maps the search URL to its fixture file", () => {
		expect(sainsburysCdp.fixtureKey({ url: searchUrl("mature cheddar") })).toBe(
			"search-mature-cheddar.html",
		);
		expect(
			sainsburysCdp.fixtureKey({ url: "https://www.sainsburys.co.uk/" }),
		).toBeNull();
	});
});

interface FakeDriver extends PageDriver {
	loaded: string[];
	closed: number;
}

function fakeDriver(
	answer: (url: string) => Promise<HttpResponse>,
): FakeDriver {
	const unused = () => {
		throw new Error("sainsburys-cdp only loads pages");
	};
	const driver: FakeDriver = {
		loaded: [],
		closed: 0,
		load: async (url) => {
			driver.loaded.push(url);
			return answer(url);
		},
		goto: unused,
		documentStatus: unused,
		cookieNames: unused,
		html: unused,
		fetch: unused,
		wait: async () => {},
		close: async () => {
			driver.closed += 1;
		},
	};
	return driver;
}

let database: SeededDatabase;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("sainsburys_cdp_test");
});

afterAll(async () => {
	if (!testAdminUrl) return;
	await database.drop();
});

describe.skipIf(!testAdminUrl)("sainsburys-cdp run", () => {
	const routes = { ...noRoutes, chromeCdpUrl: "http://chrome.test:9222" };

	test("collect.uk-daily: a sainsburys-cdp run over chrome-service writes Shelf and Card prices and closes the context", async () => {
		let allowHosts: RegExp | null = null;
		const driver = fakeDriver((url) =>
			fixtures({ url }, new AbortController().signal),
		);
		const finished = await runSource({
			db: database.db,
			adapter: createSainsburysCdp(async (_cdp, opts) => {
				allowHosts = opts.allowHosts;
				return driver;
			}),
			forDate: "2026-12-29",
			mode: { kind: "live" },
			routes,
			activeTypes: [milk],
			sleep: async () => {},
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			productsNew: 55,
			requestsByStatus: { "200": 1 },
		});
		expect(driver.loaded).toEqual([searchUrl("milk")]);
		expect(driver.closed).toBe(1);
		expect(allowHosts).not.toBeNull();
		const allow = allowHosts as unknown as RegExp;
		expect(allow.test("www.sainsburys.co.uk")).toBe(true);
		expect(allow.test("www.googletagmanager.com")).toBe(false);
		const [jersey] = await database.db
			.select({ id: product.id })
			.from(product)
			.where(eq(product.code, "8105537"));
		const rows = await database.db
			.select({ kind: price.kind, amountMinor: price.amountMinor })
			.from(price)
			.where(eq(price.productId, jersey?.id ?? ""));
		expect(rows.map((r) => [r.kind, r.amountMinor]).sort()).toEqual([
			["card", 138],
			["shelf", 185],
		]);
	});

	test("collect.one-attempt-per-run: a sainsburys-cdp run blocked by a 403 loads nothing more and still closes the context", async () => {
		const driver = fakeDriver(async () => ({
			status: 403,
			headers: {},
			body: new TextEncoder().encode("Access Denied"),
		}));
		const finished = await runSource({
			db: database.db,
			adapter: createSainsburysCdp(async () => driver),
			forDate: "2026-12-30",
			mode: { kind: "live" },
			routes,
			activeTypes: [milk, { ...milk, id: "id-2", searchTermsEn: ["butter"] }],
			sleep: async () => {},
		});
		expect(finished).toMatchObject({
			outcome: "blocked",
			stopStatus: 403,
			requestsByStatus: { "403": 1 },
		});
		expect(driver.loaded).toHaveLength(1);
		expect(driver.closed).toBe(1);
	});
});
