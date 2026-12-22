/**
 * iceland-algolia against its saved Algolia response (fixtures/), through
 * the fixture transport. No test sends a live request.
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
import { icelandAlgolia } from "./index.server";

const dir = fixturesDir("iceland-algolia", resolve(import.meta.dir, ".."));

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
	(s) => s.slug === "iceland-algolia",
)?.settings;

const real = fixtureTransport({
	dir,
	key: (req) => icelandAlgolia.fixtureKey(req),
});

/** The saved answer with `edit` applied to its parsed JSON. */
function edited(
	edit: (body: { hits: Record<string, unknown>[] }) => void,
): TransportFn {
	return async (req, signal) => {
		const res = await real(req, signal);
		const body = JSON.parse(new TextDecoder().decode(res.body));
		edit(body);
		return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) };
	};
}

async function collect(
	opts: {
		transport?: TransportFn;
		sent?: HttpRequest[];
		forDate?: string;
	} = {},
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
	for await (const o of icelandAlgolia.collect({
		...parserContext(),
		http,
		settings: icelandAlgolia.settings.parse(seedSettings ?? {}),
		forDate: opts.forDate ?? "2026-12-21",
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

const kinds = (list: Observation[]) =>
	list.map((o) => [o.kind, o.amountMinor]).sort();

describe("iceland-algolia", () => {
	test("collect.uk-daily: iceland-algolia uses the headline price.GBP as the Shelf price", async () => {
		const sent: HttpRequest[] = [];
		const { observations, skipped } = await collect({ sent });

		expect(sent).toHaveLength(1);
		const url = new URL(sent[0]?.url ?? "");
		expect(url.host).toBe("fawurxx413-dsn.algolia.net");
		expect(url.pathname).toBe(
			"/1/indexes/r1_iceuk_production__products__default",
		);
		expect(url.searchParams.get("query")).toBe("semi skimmed milk");
		expect(sent[0]?.headers?.referer).toBe("https://www.iceland.co.uk/");

		expect(skipped).toEqual([]);
		// 38 hits: 18 priced Products, 2 priced bundles, 18 with no price.
		const shelf = observations.filter((o) => o.kind === "shelf");
		expect(shelf).toHaveLength(18);
		expect(of(observations, "B60115")).toEqual([]);
		expect(of(observations, "22919")).toEqual([]);

		const [twoLitres] = of(observations, "19492");
		expect(twoLitres).toMatchObject({
			product: {
				code: "19492",
				name: "Iceland British Semi-Skimmed Milk 2 Litres",
				brand: "Iceland",
			},
			storeKey: null,
			kind: "shelf",
			amountMinor: 175,
		});
	});

	test("collect.uk-daily: iceland-algolia keeps matrixPrices in raw", async () => {
		const { observations } = await collect();
		const raw = of(observations, "19492")[0]?.product.raw as Record<
			string,
			unknown
		>;
		expect(Object.keys(raw.matrixPrices as object)).toEqual([
			"0",
			"1",
			"2",
			"3",
			"4",
			"5",
			"6",
		]);
	});

	test("collect.uk-daily: iceland-algolia reads a Promo from productPromotions open to every delivery customer", async () => {
		const { observations } = await collect();
		// "10 for £10.00" for delivery customers; "3 for £3.50" is Rapid only.
		expect(kinds(of(observations, "54122"))).toEqual([
			["promo", 100],
			["shelf", 130],
		]);
		const cravendale = of(observations, "29015");
		expect(kinds(cravendale)).toEqual([
			["promo", 200],
			["shelf", 250],
		]);
		expect(cravendale.find((o) => o.kind === "promo")).toMatchObject({
			validFrom: "2026-11-11",
			validTo: "2030-01-01",
		});
		// A promotion for named customer groups only is not open to anyone.
		expect(kinds(of(observations, "32024"))).toEqual([["shelf", 170]]);
		expect(observations.filter((o) => o.kind === "promo")).toHaveLength(3);
	});

	test("collect.uk-daily: iceland-algolia leaves out a promotion that has not started or has ended", async () => {
		const early = await collect({ forDate: "2026-11-10" });
		expect(kinds(of(early.observations, "29015"))).toEqual([["shelf", 250]]);
		const late = await collect({ forDate: "2030-01-02" });
		expect(kinds(of(late.observations, "29015"))).toEqual([["shelf", 250]]);
	});

	test("collect.uk-daily: iceland-algolia skips an in-stock hit with no price", async () => {
		const { observations, skipped } = await collect({
			transport: edited((body) => {
				const first = body.hits[0];
				if (first) first.price = null;
			}),
		});
		expect(skipped).toHaveLength(1);
		expect(of(observations, "19492")).toEqual([]);
	});

	test("collect.uk-daily: iceland-algolia fails the run on a response that is not an Algolia answer", async () => {
		await expect(
			collect({
				transport: async () => ({
					status: 200,
					body: new TextEncoder().encode("<html>moved</html>"),
					headers: {},
				}),
			}),
		).rejects.toThrow();
	});

	test("product.photo: iceland-algolia asks for image_groups and gives each Product its main photo over https", async () => {
		const sent: HttpRequest[] = [];
		const { observations } = await collect({ sent });

		const asked: unknown = JSON.parse(
			new URL(sent[0]?.url ?? "").searchParams.get("attributesToRetrieve") ??
				"[]",
		);
		expect(asked).toContain("image_groups");
		expect(of(observations, "19492")[0]?.product.imageUrl).toBe(
			"https://assets.iceland.co.uk/i/iceland/iceland_british_semi-skimmed_milk_2_litres_2l_19492.jpg?w=300",
		);
		expect(observations.length).toBeGreaterThan(0);
		for (const o of observations) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: iceland-algolia keeps the prices of a hit with no usable photo", async () => {
		const { observations, skipped } = await collect({
			transport: async (req, signal) => {
				const res = await real(req, signal);
				const body = JSON.parse(new TextDecoder().decode(res.body));
				delete body.hits[0].image_groups;
				body.hits[1].image_groups = [
					{ view_type: "main", images: [{ dis_base_link: "not a link" }] },
				];
				body.hits[2].image_groups = "changed";
				return { ...res, body: new TextEncoder().encode(JSON.stringify(body)) };
			},
		});
		expect(skipped).toEqual([]);
		for (const code of ["19492", "19491", "19502"]) {
			const [first] = of(observations, code);
			expect(first?.kind).toBe("shelf");
			expect(first?.product.imageUrl).toBeUndefined();
		}
	});

	test("collect.uk-daily: iceland-algolia is registered", () => {
		expect(adapterFor("iceland-algolia")).toBe(icelandAlgolia);
	});
});

let database: SeededDatabase;

beforeAll(async () => {
	if (testAdminUrl) database = await seededTestDatabase("iceland_test");
});

afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

describe.skipIf(!testAdminUrl)("iceland-algolia run", () => {
	test("collect.uk-daily: iceland-algolia writes Iceland Prices in a fixtures run", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: icelandAlgolia,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir },
			routes: noRoutes,
			sleep: async () => {},
		});
		expect(finished.outcome).toBe("ok");
		expect(finished.pricesSeen).toBe(21);
		expect(finished.requestsByStatus["200"]).toBe(1);

		const iceland = await chainIdBySlug(database.db, "GB", "iceland");
		const [milk] = await database.db
			.select()
			.from(product)
			.where(and(eq(product.chainId, iceland), eq(product.code, "19492")));
		expect(milk).toMatchObject({ sizeUnit: "ml", packCount: 1 });
		expect(Number(milk?.sizeQuantity)).toBe(2000);
		const rows = await database.db
			.select()
			.from(price)
			.where(eq(price.productId, milk?.id ?? ""));
		expect(rows.map((r) => [r.kind, r.amountMinor, r.storeId])).toEqual([
			["shelf", 175, null],
		]);
	});
});
