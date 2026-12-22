/**
 * asda-algolia against its saved Algolia response (fixtures/), through the
 * fixture transport. No test sends a live request.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { photoUrl } from "#/lib/photo";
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
import { asdaAlgolia } from "./index.server";

const dir = fixturesDir("asda-algolia", resolve(import.meta.dir, ".."));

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
	(s) => s.slug === "asda-algolia",
)?.settings;

async function collect(
	opts: {
		transport?: TransportFn;
		types?: ActiveType[];
		sent?: HttpRequest[];
	} = {},
): Promise<{ observations: Observation[]; skipped: string[] }> {
	const base =
		opts.transport ??
		fixtureTransport({ dir, key: (req) => asdaAlgolia.fixtureKey(req) });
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
	for await (const o of asdaAlgolia.collect({
		...parserContext(),
		http,
		settings: asdaAlgolia.settings.parse(seedSettings ?? {}),
		forDate: "2026-12-21",
		activeTypes: opts.types ?? [semiSkimmed],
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

describe("asda-algolia", () => {
	test("collect.uk-daily: asda-algolia parses Products, sizes and Shelf prices", async () => {
		const sent: HttpRequest[] = [];
		const { observations, skipped } = await collect({ sent });

		expect(sent).toHaveLength(1);
		const url = new URL(sent[0]?.url ?? "");
		expect(url.host).toBe("8i6wskccnv-dsn.algolia.net");
		expect(url.pathname).toBe("/1/indexes/ASDA_PRODUCTS");
		expect(url.searchParams.get("query")).toBe("semi skimmed milk");
		expect(sent[0]?.headers?.["x-algolia-application-id"]).toBe("8I6WSKCCNV");
		expect(sent[0]?.headers?.["x-algolia-api-key"]).toBeTruthy();

		expect(skipped).toEqual([]);
		const shelf = observations.filter((o) => o.kind === "shelf");
		expect(new Set(shelf.map((o) => o.product.code)).size).toBe(40);
		expect(shelf).toHaveLength(40);

		const [fourPints] = of(observations, "165468");
		expect(fourPints).toMatchObject({
			product: {
				code: "165468",
				name: "ASDA British Milk Semi Skimmed 4 Pints",
				brand: "ASDA",
				sizeText: "4 PINT",
			},
			storeKey: null,
			kind: "shelf",
			amountMinor: 175,
		});
		expect(of(observations, "165468")).toHaveLength(1);

		// A brand the name leaves out is put in front of it.
		const [cravendale] = of(observations, "489747");
		expect(cravendale?.product.name).toBe(
			"Cravendale Arla Filtered Fresh Semi Skimmed Milk 2L Fresher for Longer",
		);
		expect(cravendale?.amountMinor).toBe(250);
		expect(of(observations, "538241")[0]?.amountMinor).toBe(130);
	});

	test("collect.uk-daily: asda-algolia reads an OFFER item with a higher WASPRICE as a Promo plus a Shelf price", async () => {
		const { observations } = await collect();
		const longLife = of(observations, "3516819");
		expect(longLife.map((o) => [o.kind, o.amountMinor]).sort()).toEqual([
			["promo", 600],
			["shelf", 614],
		]);
		// "Dropped" with WASPRICE equal to PRICE is no promotion.
		expect(of(observations, "165999").map((o) => o.kind)).toEqual(["shelf"]);
		expect(observations.filter((o) => o.kind === "promo")).toHaveLength(1);
	});

	test("collect.uk-daily: asda-algolia keeps each Product once when two types find it", async () => {
		const sent: HttpRequest[] = [];
		const { observations } = await collect({
			sent,
			types: [
				semiSkimmed,
				{
					...semiSkimmed,
					id: "00000000-0000-4000-8000-000000000002",
					slug: "again",
				},
			],
		});
		expect(sent).toHaveLength(2);
		expect(observations.filter((o) => o.kind === "shelf")).toHaveLength(40);
	});

	test("collect.uk-daily: asda-algolia skips a search with no answer and goes on", async () => {
		const { observations, skipped } = await collect({
			types: [
				{
					...semiSkimmed,
					slug: "no-fixture",
					searchTermsEn: ["no such thing"],
				},
				semiSkimmed,
			],
		});
		expect(skipped).toHaveLength(1);
		expect(observations.length).toBeGreaterThan(0);
	});

	test("collect.uk-daily: asda-algolia skips a hit with no price for its zone", async () => {
		const real = fixtureTransport({
			dir,
			key: (req) => asdaAlgolia.fixtureKey(req),
		});
		const { observations, skipped } = await collect({
			transport: async (req, signal) => {
				const res = await real(req, signal);
				const body = JSON.parse(new TextDecoder().decode(res.body));
				body.hits[0].PRICES = { SC: body.hits[0].PRICES.SC };
				return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) };
			},
		});
		expect(skipped).toHaveLength(1);
		expect(of(observations, "165468")).toEqual([]);
	});

	test("collect.uk-daily: asda-algolia fails the run on a response that is not an Algolia answer", async () => {
		await expect(
			collect({
				transport: async () => ({
					status: 200,
					body: new TextEncoder().encode('{"message":"changed"}'),
					headers: {},
				}),
			}),
		).rejects.toThrow();
	});

	test("product.photo: asda-algolia asks for IMAGE_ID and gives each Product its Scene7 photo", async () => {
		const sent: HttpRequest[] = [];
		const { observations } = await collect({ sent });

		const asked: unknown = JSON.parse(
			new URL(sent[0]?.url ?? "").searchParams.get("attributesToRetrieve") ??
				"[]",
		);
		expect(asked).toContain("IMAGE_ID");
		expect(of(observations, "165468")[0]?.product.imageUrl).toBe(
			"https://asdagroceries.scene7.com/is/image/asdagroceries/20337087?wid=300",
		);
		expect(of(observations, "489747")[0]?.product.imageUrl).toBe(
			"https://asdagroceries.scene7.com/is/image/asdagroceries/5000181024043?wid=300",
		);
		expect(observations.length).toBeGreaterThan(0);
		for (const o of observations) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: asda-algolia keeps the prices of a hit with no usable IMAGE_ID", async () => {
		const real = fixtureTransport({
			dir,
			key: (req) => asdaAlgolia.fixtureKey(req),
		});
		const { observations, skipped } = await collect({
			transport: async (req, signal) => {
				const res = await real(req, signal);
				const body = JSON.parse(new TextDecoder().decode(res.body));
				delete body.hits[0].IMAGE_ID;
				body.hits[1].IMAGE_ID = 42;
				return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) };
			},
		});
		expect(skipped).toEqual([]);
		for (const code of ["165468", "489747"]) {
			const [first] = of(observations, code);
			expect(first?.kind).toBe("shelf");
			expect(first?.product.imageUrl).toBeUndefined();
		}
	});

	test("collect.uk-daily: asda-algolia is registered", () => {
		expect(adapterFor("asda-algolia")).toBe(asdaAlgolia);
	});
});

let database: SeededDatabase;

beforeAll(async () => {
	if (testAdminUrl) database = await seededTestDatabase("asda_test");
});

afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

describe.skipIf(!testAdminUrl)("asda-algolia run", () => {
	test("collect.uk-daily: asda-algolia writes Asda Prices in a fixtures run", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: asdaAlgolia,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir },
			routes: noRoutes,
			sleep: async () => {},
		});
		expect(finished.outcome).toBe("ok");
		expect(finished.pricesSeen).toBe(41);
		// One request per active type; only the milk search has a fixture.
		expect(finished.requestsByStatus["200"]).toBe(1);

		const asda = await chainIdBySlug(database.db, "GB", "asda");
		const [milk] = await database.db
			.select()
			.from(product)
			.where(and(eq(product.chainId, asda), eq(product.code, "165468")));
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
