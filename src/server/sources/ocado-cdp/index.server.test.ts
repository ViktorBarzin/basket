/**
 * ocado-cdp against its saved search answer (fixtures/search-milk.json, one
 * live request through chrome-service on 2026-12-21) and a fake page driver
 * in place of chrome-service. No test sends a live request.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { parserContext } from "#/test/collect-context.server";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { RequestFailed, SourceBlocked } from "../../collect/errors.server";
import { fixtureTransport } from "../../collect/fixture-transport.server";
import { runSource } from "../../collect/run.server";
import { price, product, run } from "../../db/schema.server";
import type { PageDriver } from "../browser.server";
import type {
	ActiveType,
	HttpRequest,
	HttpResponse,
	Observation,
} from "../types.server";
import {
	createOcadoCdp,
	ocadoCdp,
	openOcadoSession,
	searchUrl,
	WARM_URL,
} from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");

const milk: ActiveType = {
	id: "00000000-0000-0000-0000-000000000001",
	slug: "semi-skimmed-milk-2-pints",
	nameEn: "Semi-skimmed milk, 2 pints",
	nameBg: "Мляко",
	unit: "ml",
	bandMin: 500,
	bandMax: 2500,
	searchTermsEn: ["milk", "semi skimmed milk"],
	searchTermsBg: [],
};

const fromFixtures = fixtureTransport({
	dir: FIXTURES,
	key: (req) => ocadoCdp.fixtureKey(req),
});

function fixtureAnswer(req: HttpRequest): Promise<HttpResponse> {
	return fromFixtures(req, new AbortController().signal);
}

/** Collects every observation with an http that answers from fixtures. */
async function collectFromFixtures(
	types: ActiveType[],
	answer: (req: HttpRequest) => Promise<HttpResponse> = fixtureAnswer,
): Promise<{ observations: Observation[]; skipped: string[]; urls: string[] }> {
	const observations: Observation[] = [];
	const skipped: string[] = [];
	const urls: string[] = [];
	const settings = ocadoCdp.settings.parse({});
	for await (const o of ocadoCdp.collect({
		...parserContext(),
		http: {
			request: (req) => {
				urls.push(req.url);
				return answer(req);
			},
		},
		settings,
		forDate: "2026-12-21",
		activeTypes: types,
		archive: {
			put: () => Promise.reject(new Error("no archive")),
			get: () => Promise.resolve(null),
		},
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		observations.push(o);
	return { observations, skipped, urls };
}

interface FakeDriver extends PageDriver {
	closed: number;
	fetched: HttpRequest[];
	visited: string[];
}

/**
 * A page that clears the AWS WAF challenge after `clearAfter` polls and then
 * answers fetches with `answer`.
 */
function fakeDriver(
	opts: {
		firstStatus?: number | null;
		laterStatus?: number | null;
		clearAfter?: number;
		html?: string;
		answer?: (req: HttpRequest) => Promise<HttpResponse>;
	} = {},
): FakeDriver {
	let polls = 0;
	const clearAfter = opts.clearAfter ?? 2;
	const driver: FakeDriver = {
		closed: 0,
		fetched: [],
		visited: [],
		goto: async (url) => {
			driver.visited.push(url);
			return opts.firstStatus === undefined ? 202 : opts.firstStatus;
		},
		documentStatus: () =>
			polls >= clearAfter && opts.laterStatus !== undefined
				? opts.laterStatus
				: polls >= clearAfter
					? 200
					: 202,
		cookieNames: async () => {
			polls += 1;
			return polls >= clearAfter
				? ["VISITORID", "aws-waf-token"]
				: ["VISITORID"];
		},
		html: async () =>
			polls >= clearAfter
				? (opts.html ??
					'<script>window.s={"session":{"csrf":{"token":"tok-123"}}}</script>')
				: "<html>challenge</html>",
		fetch: async (req) => {
			driver.fetched.push(req);
			return (opts.answer ?? fixtureAnswer)(req);
		},
		load: async () => {
			throw new Error("ocado-cdp never loads a page by load()");
		},
		wait: async () => {},
		close: async () => {
			driver.closed += 1;
		},
	};
	return driver;
}

const fastTimings = { clearTimeoutMs: 1_000, csrfGraceMs: 0, pollMs: 0 };

describe("ocado-cdp parser", () => {
	test("collect.uk-daily: ocado-cdp parses Shelf and Promo prices from a search answer", async () => {
		const { observations, skipped, urls } = await collectFromFixtures([milk]);
		expect(urls).toEqual([searchUrl("milk", 50)]);
		expect(skipped).toEqual([]);

		const shelf = observations.filter((o) => o.kind === "shelf");
		const promo = observations.filter((o) => o.kind === "promo");
		// 50 entries on the page: 47 Products (3 adverts repeat a listed one),
		// 6 of them with a Promo price below the Shelf price.
		expect(new Set(shelf.map((o) => o.product.code)).size).toBe(47);
		expect(shelf).toHaveLength(47);
		expect(promo).toHaveLength(6);
		expect(observations.every((o) => o.storeKey === null)).toBe(true);

		const semi = shelf.find((o) => o.product.code === "78914011");
		expect(semi).toMatchObject({
			product: {
				code: "78914011",
				name: "Ocado British Semi Skimmed Milk 4 Pints",
				brand: "Ocado",
				sizeText: "2.272L",
			},
			storeKey: null,
			kind: "shelf",
			amountMinor: 175,
		});

		// Cravendale whole milk 3L: "Now £3, was £3.90".
		const cravendale = observations.filter(
			(o) => o.product.code === "392998011",
		);
		expect(cravendale.map((o) => [o.kind, o.amountMinor]).sort()).toEqual([
			["promo", 300],
			["shelf", 390],
		]);
	});

	test("collect.uk-daily: ocado-cdp keeps a small raw record with the offers, not the images", async () => {
		const { observations } = await collectFromFixtures([milk]);
		const yeo = observations.find((o) => o.product.code === "30567011");
		expect(yeo?.product.raw).toMatchObject({
			productId: "590cb3fd-45f7-4827-8711-1af0c2ace8fb",
			retailerProductId: "30567011",
			price: { amount: "3.15", currency: "GBP" },
			offers: ["Buy any 2 for £4.50"],
		});
		expect(JSON.stringify(yeo?.product.raw)).not.toContain("images-v3");
	});

	test("collect.uk-daily: ocado-cdp searches each active type once by its first English term", async () => {
		const cream: ActiveType = {
			...milk,
			id: "00000000-0000-0000-0000-000000000002",
			slug: "double-cream",
			searchTermsEn: ["double cream"],
		};
		const noTerms: ActiveType = {
			...milk,
			id: "00000000-0000-0000-0000-000000000003",
			searchTermsEn: [],
		};
		const twice: ActiveType = {
			...milk,
			id: "00000000-0000-0000-0000-000000000004",
		};
		const { urls, skipped } = await collectFromFixtures([
			milk,
			cream,
			noTerms,
			twice,
		]);
		expect(urls).toEqual([
			searchUrl("milk", 50),
			searchUrl("double cream", 50),
		]);
		// The fixture transport has no answer for "double cream": skipped, not fatal.
		expect(skipped).toEqual(['search "double cream" answered 404']);
	});

	test("collect.uk-daily: ocado-cdp skips one unreadable product and goes on", async () => {
		const page = JSON.parse(
			await readFile(join(FIXTURES, "search-milk.json"), "utf8"),
		) as { productGroups: { decoratedProducts: Record<string, unknown>[] }[] };
		for (const group of page.productGroups)
			for (const item of group.decoratedProducts)
				if (item.retailerProductId === "78914011")
					item.price = { amount: "free", currency: "GBP" };
		const body = new TextEncoder().encode(JSON.stringify(page));
		const { observations, skipped } = await collectFromFixtures(
			[milk],
			async () => ({
				status: 200,
				body,
				headers: {},
			}),
		);
		expect(skipped).toHaveLength(1);
		expect(new Set(observations.map((o) => o.product.code)).size).toBe(46);
		expect(observations.some((o) => o.product.code === "78914011")).toBe(false);
	});

	/**
	 * The saved answer had its image fields removed (docs/research/2026-12-21-live-probes.md),
	 * so these tests put back `image` in the shape the same platform's search
	 * answer gives (morrisons-ws's fixture): `{src, description, imageId}`,
	 * `src` an absolute 300x300 address. The two addresses are Ocado's own for
	 * these products, as published by third-party Ocado API docs.
	 */
	async function withImages(
		images: Record<string, unknown>,
	): Promise<Observation[]> {
		const page = JSON.parse(
			await readFile(join(FIXTURES, "search-milk.json"), "utf8"),
		) as { productGroups: { decoratedProducts: Record<string, unknown>[] }[] };
		for (const group of page.productGroups)
			for (const item of group.decoratedProducts) {
				const id = String(item.retailerProductId);
				if (id in images) item.image = images[id];
			}
		const body = new TextEncoder().encode(JSON.stringify(page));
		const { observations, skipped } = await collectFromFixtures(
			[milk],
			async () => ({ status: 200, body, headers: {} }),
		);
		expect(skipped).toEqual([]);
		return observations;
	}

	test("product.photo: ocado-cdp gives each Product the 300x300 photo its search entry names", async () => {
		const yeo =
			"https://www.ocado.com/images-v3/eafa5127-d256-497b-9609-4869092accd6/b84fb9e5-a887-484b-b054-366cf96d3923/300x300.jpg";
		const observations = await withImages({
			"30568011": {
				src: yeo,
				description: "Yeo Valley Organic Fresh Semi Skimmed Milk",
				imageId: "b84fb9e5-a887-484b-b054-366cf96d3923",
			},
			"78914011": {
				src: "/images-v3/eafa5127-d256-497b-9609-4869092accd6/5a1c151c-ad7f-4f6f-b7f6-c5a789cb3b96/300x300.jpg",
			},
		});
		const photoOf = (code: string) =>
			new Set(
				observations
					.filter((o) => o.product.code === code)
					.map((o) => o.product.imageUrl),
			);
		expect(photoOf("30568011")).toEqual(new Set([yeo]));
		expect(photoOf("78914011")).toEqual(
			new Set([
				"https://www.ocado.com/images-v3/eafa5127-d256-497b-9609-4869092accd6/5a1c151c-ad7f-4f6f-b7f6-c5a789cb3b96/300x300.jpg",
			]),
		);
		// Products with no image field have no photo.
		expect(photoOf("30567011")).toEqual(new Set([undefined]));
		// The raw record stays small: the photo is not in it.
		const raw = observations.find((o) => o.product.code === "30568011");
		expect(JSON.stringify(raw?.product.raw)).not.toContain("images-v3");
	});

	test("product.photo: ocado-cdp reads a product whose image it cannot use, with no photo", async () => {
		const observations = await withImages({
			"30568011": { description: "no src" },
			"78914011": "not an object",
			"30567011": { src: "" },
		});
		expect(new Set(observations.map((o) => o.product.code)).size).toBe(47);
		const touched = observations.filter((o) =>
			["30568011", "78914011", "30567011"].includes(o.product.code),
		);
		expect(touched.length).toBeGreaterThanOrEqual(3);
		expect(touched.every((o) => o.product.imageUrl === undefined)).toBe(true);
	});

	test("collect.uk-daily: ocado-cdp ends the run on an answer that is not a search page", async () => {
		await expect(
			collectFromFixtures([milk], async () => ({
				status: 200,
				body: new TextEncoder().encode('{"error":"nope"}'),
				headers: {},
			})),
		).rejects.toThrow();
		await expect(
			collectFromFixtures([milk], async () => ({
				status: 200,
				body: new TextEncoder().encode("<html>"),
				headers: {},
			})),
		).rejects.toThrow("parse");
	});

	test("collect.uk-daily: ocado-cdp ends the run when the AWS WAF challenge comes back", async () => {
		await expect(
			collectFromFixtures([milk], async () => ({
				status: 202,
				body: new Uint8Array(),
				headers: {},
			})),
		).rejects.toThrow("AWS WAF");
	});

	test("ocado-cdp maps the search URL to its fixture file", () => {
		expect(ocadoCdp.fixtureKey({ url: searchUrl("milk", 50) })).toBe(
			"search-milk.json",
		);
		expect(
			ocadoCdp.fixtureKey({ url: searchUrl("Semi Skimmed Milk", 50) }),
		).toBe("search-semi-skimmed-milk.json");
		expect(ocadoCdp.fixtureKey({ url: "https://www.ocado.com/" })).toBeNull();
	});
});

describe("ocado-cdp browser session", () => {
	test("collect.uk-daily: ocado-cdp loads ocado.com once, waits for the WAF token and sends the CSRF token", async () => {
		const driver = fakeDriver({ clearAfter: 3 });
		const session = await openOcadoSession(driver, fastTimings);
		expect(driver.visited).toEqual([WARM_URL]);
		const res = await session.request({ url: searchUrl("milk", 50) });
		expect(res.status).toBe(200);
		expect(driver.fetched[0]?.headers?.["x-csrf-token"]).toBe("tok-123");
		await session.close();
		expect(driver.closed).toBe(1);
	});

	test("collect.uk-daily: ocado-cdp goes on without a CSRF token when the page has none", async () => {
		const driver = fakeDriver({ html: "<html>no token</html>" });
		const session = await openOcadoSession(driver, fastTimings);
		await session.request({ url: searchUrl("milk", 50) });
		expect(driver.fetched[0]?.headers?.["x-csrf-token"]).toBeUndefined();
		await session.close();
	});

	test("collect.one-attempt-per-run: ocado-cdp stops at a 403 on the first page load and closes the context", async () => {
		const driver = fakeDriver({ firstStatus: 403 });
		const err = await openOcadoSession(driver, fastTimings).catch(
			(e: unknown) => e,
		);
		expect(err).toBeInstanceOf(SourceBlocked);
		expect((err as SourceBlocked).status).toBe(403);
		expect(driver.closed).toBe(1);
	});

	test("collect.one-attempt-per-run: ocado-cdp stops when the page reloads into a 429 and closes the context", async () => {
		const driver = fakeDriver({ laterStatus: 429 });
		const err = await openOcadoSession(driver, fastTimings).catch(
			(e: unknown) => e,
		);
		expect(err).toBeInstanceOf(SourceBlocked);
		expect((err as SourceBlocked).status).toBe(429);
		expect(driver.closed).toBe(1);
	});

	test("ocado-cdp ends with a timeout when the WAF challenge never clears, and closes the context", async () => {
		const driver = fakeDriver({ clearAfter: Number.POSITIVE_INFINITY });
		const err = await openOcadoSession(driver, {
			...fastTimings,
			clearTimeoutMs: 5,
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(RequestFailed);
		expect((err as RequestFailed).reason).toBe("timeout");
		expect(driver.closed).toBe(1);
	});
});

let database: SeededDatabase;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("ocado_cdp_test");
});

afterAll(async () => {
	if (!testAdminUrl) return;
	await database.drop();
});

describe.skipIf(!testAdminUrl)("ocado-cdp run", () => {
	const routes = { ...noRoutes, chromeCdpUrl: "http://chrome.test:9222" };

	test("collect.uk-daily: an ocado-cdp run over chrome-service writes Shelf and Promo prices and closes the context", async () => {
		const driver = fakeDriver();
		const finished = await runSource({
			db: database.db,
			adapter: createOcadoCdp(async () => driver, fastTimings),
			forDate: "2026-12-21",
			mode: { kind: "live" },
			routes,
			activeTypes: [milk],
			sleep: async () => {},
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			pricesSeen: 53,
			productsNew: 47,
			requestsByStatus: { "200": 1 },
		});
		expect(driver.closed).toBe(1);
		const [cravendale] = await database.db
			.select({ id: product.id })
			.from(product)
			.where(eq(product.code, "392998011"));
		const rows = await database.db
			.select({ kind: price.kind, amountMinor: price.amountMinor })
			.from(price)
			.where(eq(price.productId, cravendale?.id ?? ""));
		expect(rows.map((r) => [r.kind, r.amountMinor]).sort()).toEqual([
			["promo", 300],
			["shelf", 390],
		]);
	});

	test("collect.uk-daily: an ocado-cdp run blocked by a 403 sends nothing more and still closes the context", async () => {
		const cream: ActiveType = {
			...milk,
			id: "00000000-0000-0000-0000-000000000002",
			searchTermsEn: ["double cream"],
		};
		const driver = fakeDriver({
			answer: async () => ({
				status: 403,
				body: new Uint8Array(),
				headers: {},
			}),
		});
		const finished = await runSource({
			db: database.db,
			adapter: createOcadoCdp(async () => driver, fastTimings),
			forDate: "2026-12-22",
			mode: { kind: "live" },
			routes,
			activeTypes: [milk, cream],
			sleep: async () => {},
		});
		expect(finished).toMatchObject({
			outcome: "blocked",
			stopStatus: 403,
			requestsByStatus: { "403": 1 },
		});
		expect(driver.fetched).toHaveLength(1);
		expect(driver.closed).toBe(1);
	});

	test("collect.uk-daily: an ocado-cdp run whose first page load is refused is blocked and closes the context", async () => {
		const driver = fakeDriver({ firstStatus: 403 });
		const finished = await runSource({
			db: database.db,
			adapter: createOcadoCdp(async () => driver, fastTimings),
			forDate: "2026-12-23",
			mode: { kind: "live" },
			routes,
			activeTypes: [milk],
			sleep: async () => {},
		});
		expect(finished).toMatchObject({ outcome: "blocked", stopStatus: 403 });
		expect(driver.fetched).toHaveLength(0);
		expect(driver.closed).toBe(1);
		const runs = await database.db
			.select({ outcome: run.outcome })
			.from(run)
			.where(eq(run.id, finished.id));
		expect(runs[0]?.outcome).toBe("blocked");
	});
});
