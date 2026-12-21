/**
 * aldi-search against its saved product-search response (fixtures/),
 * through the fixture transport. No test sends a live request.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import {
	fixturesDir,
	fixtureTransport,
} from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import { runSource } from "#/server/collect/run.server";
import { price, product } from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import { seedSources } from "#/server/db/seed-data.server";
import { parserContext } from "#/test/collect-context.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { adapterFor } from "../registry.server";
import type { ActiveType, HttpRequest, Observation } from "../types.server";
import { aldiSearch } from "./index.server";

const dir = fixturesDir("aldi-search", resolve(import.meta.dir, ".."));

const semiSkimmed: ActiveType = {
	id: "00000000-0000-4000-8000-000000000001",
	slug: "semi-skimmed-milk-2-pints",
	nameEn: "semi-skimmed milk, 2 pints",
	nameBg: "полуобезмаслено мляко, 2 пинти",
	unit: "ml",
	bandMin: 500,
	bandMax: 2500,
	searchTermsEn: ["semi skimmed milk"],
	searchTermsBg: [],
};

const seedSettings = seedSources.find(
	(s) => s.slug === "aldi-search",
)?.settings;

const real = fixtureTransport({
	dir,
	key: (req) => aldiSearch.fixtureKey(req),
});

/** The saved answer with `edit` applied to its parsed JSON. */
function edited(
	edit: (body: { data: Record<string, unknown>[] }) => void,
): TransportFn {
	return async (req, signal) => {
		const res = await real(req, signal);
		const body = JSON.parse(new TextDecoder().decode(res.body));
		edit(body);
		return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) };
	};
}

async function collect(
	opts: { transport?: TransportFn; sent?: HttpRequest[] } = {},
): Promise<{ observations: Observation[]; skipped: string[] }> {
	const base = opts.transport ?? real;
	const http = createSourceHttp({
		transport: (req, signal) => {
			opts.sent?.push(req);
			return base(req, signal);
		},
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const skipped: string[] = [];
	const observations: Observation[] = [];
	for await (const o of aldiSearch.collect({
		...parserContext(),
		http,
		settings: aldiSearch.settings.parse(seedSettings ?? {}),
		forDate: "2026-12-21",
		activeTypes: [semiSkimmed],
		archive: {
			put: () => Promise.reject(new Error("no archive")),
			get: async () => null,
		},
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		observations.push(o);
	return { observations, skipped };
}

const of = (list: Observation[], code: string) =>
	list.filter((o) => o.product.code === code);

describe("aldi-search", () => {
	test("collect.uk-daily: aldi-search reads pence Shelf prices", async () => {
		const sent: HttpRequest[] = [];
		const { observations, skipped } = await collect({ sent });

		expect(sent).toHaveLength(1);
		const url = new URL(sent[0]?.url ?? "");
		expect(url.host).toBe("asl.api.aldi.co.uk");
		expect(url.pathname).toBe("/commerce/v3/product-search");
		expect(Object.fromEntries(url.searchParams)).toEqual({
			currency: "GBP",
			serviceType: "walk-in",
			q: "semi skimmed milk",
			limit: "60",
			offset: "0",
			servicePoint: "C091",
		});

		expect(skipped).toEqual([]);
		expect(observations).toHaveLength(60);
		expect(observations.every((o) => o.kind === "shelf")).toBe(true);

		const [twoPints] = of(observations, "000000000416712001");
		expect(twoPints).toMatchObject({
			product: {
				code: "000000000416712001",
				name: "COWBELLE British Semi Skimmed Milk 1.8% Fat",
				brand: "COWBELLE",
				sizeText: "1.136 l",
			},
			storeKey: null,
			kind: "shelf",
			amountMinor: 125,
		});
		expect(of(observations, "000000000000534181")[0]?.amountMinor).toBe(65);
	});

	test("collect.uk-daily: aldi-search reads a was price as a Shelf price and the price as a Promo", async () => {
		const { observations } = await collect({
			transport: edited((body) => {
				const first = body.data[0];
				if (first)
					first.price = {
						...(first.price as object),
						wasPriceDisplay: "£1.19",
					};
			}),
		});
		expect(
			of(observations, "000000000000416563")
				.map((o) => [o.kind, o.amountMinor])
				.sort(),
		).toEqual([
			["promo", 95],
			["shelf", 119],
		]);
	});

	test("collect.uk-daily: aldi-search skips an item with no price and goes on", async () => {
		const { observations, skipped } = await collect({
			transport: edited((body) => {
				const first = body.data[0];
				if (first) first.price = null;
			}),
		});
		expect(skipped).toHaveLength(1);
		expect(observations).toHaveLength(59);
	});

	test("collect.uk-daily: aldi-search fails the run on a response with no data list", async () => {
		await expect(
			collect({
				transport: async () => ({
					status: 200,
					body: new TextEncoder().encode('{"errors":[]}'),
					headers: {},
				}),
			}),
		).rejects.toThrow();
	});

	test("collect.uk-daily: aldi-search is registered", () => {
		expect(adapterFor("aldi-search")).toBe(aldiSearch);
	});
});

let database: SeededDatabase;

beforeAll(async () => {
	if (testAdminUrl) database = await seededTestDatabase("aldi_test");
});

afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

describe.skipIf(!testAdminUrl)("aldi-search run", () => {
	test("collect.uk-daily: aldi-search writes Aldi Prices in a fixtures run", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: aldiSearch,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir },
			routes: noRoutes,
			sleep: async () => {},
		});
		expect(finished.outcome).toBe("ok");
		expect(finished.pricesSeen).toBe(60);
		expect(finished.requestsByStatus["200"]).toBe(1);

		const aldi = await chainIdBySlug(database.db, "GB", "aldi");
		const [milk] = await database.db
			.select()
			.from(product)
			.where(
				and(eq(product.chainId, aldi), eq(product.code, "000000000000416770")),
			);
		expect(milk).toMatchObject({ sizeUnit: "ml", packCount: 1 });
		expect(Number(milk?.sizeQuantity)).toBe(2272);
		const rows = await database.db
			.select()
			.from(price)
			.where(eq(price.productId, milk?.id ?? ""));
		expect(rows.map((r) => [r.kind, r.amountMinor, r.storeId])).toEqual([
			["shelf", 175, null],
		]);
	});
});
