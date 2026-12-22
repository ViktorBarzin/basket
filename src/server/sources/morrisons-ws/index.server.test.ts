/**
 * morrisons-ws against its saved product-pages search response (fixtures/),
 * through the fixture transport. No test sends a live request.
 *
 * The saved response has no More Card price and no single-item offer, so
 * those tests add one to a saved Product, in the shape the Ocado platform
 * uses (a `promotions` entry, with `promoPrice` for the reduced amount).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
import { chain, price, product } from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import { parserContext } from "#/test/collect-context.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { adapterFor } from "../registry.server";
import type { ActiveType, HttpRequest, Observation } from "../types.server";
import { morrisonsWs } from "./index.server";

const dir = fixturesDir("morrisons-ws", resolve(import.meta.dir, ".."));
const FIXTURE = "search-semi-skimmed-milk.json";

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

type Product = Record<string, unknown>;
type Body = { productGroups: { decoratedProducts: Product[] }[] };

/** The saved answer with `edit` applied to the Product with `code`. */
async function editedBody(
	code: string,
	edit: (p: Product) => void,
): Promise<string> {
	const body: Body = JSON.parse(await readFile(join(dir, FIXTURE), "utf8"));
	for (const g of body.productGroups)
		for (const p of g.decoratedProducts)
			if (p.retailerProductId === code) edit(p);
	return JSON.stringify(body);
}

const real = fixtureTransport({
	dir,
	key: (req) => morrisonsWs.fixtureKey(req),
});

function answering(text: string): TransportFn {
	return async () => ({
		status: 200,
		body: new TextEncoder().encode(text),
		headers: { "content-type": "application/json" },
	});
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
	for await (const o of morrisonsWs.collect({
		...parserContext(),
		http,
		settings: morrisonsWs.settings.parse({}),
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

const kinds = (list: Observation[]) =>
	list.map((o) => [o.kind, o.amountMinor]).sort();

const moreCard = {
	promoId: "test-more-card",
	description: "More Card Price £1.50",
	type: "OFFER",
	presentationMode: "DEFAULT",
	limitReached: false,
};

describe("morrisons-ws", () => {
	test("collect.uk-daily: morrisons-ws gives Shelf prices for every Product", async () => {
		const sent: HttpRequest[] = [];
		const { observations, skipped } = await collect({ sent });

		expect(sent).toHaveLength(1);
		const url = new URL(sent[0]?.url ?? "");
		expect(url.host).toBe("groceries.morrisons.com");
		expect(url.pathname).toBe("/api/webproductpagews/v6/product-pages/search");
		expect(url.searchParams.get("q")).toBe("semi skimmed milk");
		expect(url.searchParams.get("maxPageSize")).toBe("40");

		expect(skipped).toEqual([]);
		const shelf = observations.filter((o) => o.kind === "shelf");
		expect(shelf).toHaveLength(40);
		expect(new Set(shelf.map((o) => o.product.code)).size).toBe(40);

		const [fourPints] = of(observations, "113240422");
		expect(fourPints).toMatchObject({
			product: {
				code: "113240422",
				name: "Morrisons British Semi Skimmed Milk 4 Pint",
				brand: "Morrisons",
				sizeText: "2.272L",
			},
			storeKey: null,
			kind: "shelf",
			amountMinor: 175,
		});
		const raw = fourPints?.product.raw as Product;
		expect(raw.images).toBeUndefined();
		expect(raw.price).toEqual({ amount: "1.75", currency: "GBP" });
	});

	test("collect.uk-daily: morrisons-ws gives a Promo price for a multi-buy at its unit price", async () => {
		const { observations } = await collect();
		// "Buy 2 for £4" on 2 L bottles.
		expect(kinds(of(observations, "103084876"))).toEqual([
			["promo", 200],
			["shelf", 265],
		]);
		expect(kinds(of(observations, "112316122"))).toEqual([
			["promo", 200],
			["shelf", 250],
		]);
		// "Bigger Pack - Save 23%" names no price.
		expect(kinds(of(observations, "103039311"))).toEqual([["shelf", 615]]);
		expect(observations.filter((o) => o.kind === "promo")).toHaveLength(3);
	});

	test("collect.uk-daily: morrisons-ws gives a Promo price for a single-item offer with a promoPrice", async () => {
		const { observations } = await collect({
			transport: answering(
				await editedBody("113240422", (p) => {
					p.promoPrice = { amount: "1.50", currency: "GBP" };
					p.promotions = [{ ...moreCard, description: "Now £1.50 Was £1.75" }];
				}),
			),
		});
		expect(kinds(of(observations, "113240422"))).toEqual([
			["promo", 150],
			["shelf", 175],
		]);
	});

	test("price.card-needs-card: morrisons-ws marks a More Card price as a Card price", async () => {
		const { observations } = await collect({
			transport: answering(
				await editedBody("113240422", (p) => {
					p.promotions = [moreCard];
				}),
			),
		});
		expect(kinds(of(observations, "113240422"))).toEqual([
			["card", 150],
			["shelf", 175],
		]);
	});

	test("price.card-needs-card: morrisons-ws reads a loyalty promotion's promoPrice as a Card price, not a Promo", async () => {
		const { observations } = await collect({
			transport: answering(
				await editedBody("113240422", (p) => {
					p.promoPrice = { amount: "1.40", currency: "GBP" };
					p.promotions = [
						{ ...moreCard, type: "LOYALTY", description: "More Card Price" },
					];
				}),
			),
		});
		expect(kinds(of(observations, "113240422"))).toEqual([
			["card", 140],
			["shelf", 175],
		]);
	});

	test("collect.uk-daily: morrisons-ws skips a Product with no price and goes on", async () => {
		const { observations, skipped } = await collect({
			transport: answering(
				await editedBody("113240422", (p) => {
					p.price = null;
				}),
			),
		});
		expect(skipped).toHaveLength(1);
		expect(of(observations, "113240422")).toEqual([]);
		expect(observations.filter((o) => o.kind === "shelf")).toHaveLength(39);
	});

	test("collect.uk-daily: morrisons-ws fails the run on a response with no product groups", async () => {
		await expect(
			collect({ transport: answering('{"error":"gone"}') }),
		).rejects.toThrow();
	});

	test("product.photo: morrisons-ws gives each Product its 300 px photo", async () => {
		const { observations } = await collect();

		expect(of(observations, "113240422")[0]?.product.imageUrl).toBe(
			"https://groceries.morrisons.com/images-v3/4b85987b-1398-4173-a0c1-3546047c9d74/3c300050-42e8-44e1-bff3-b75486fa974d/300x300.jpg",
		);
		// The one Product the photo capture did not list has no image field.
		expect(of(observations, "111659529")[0]?.product.imageUrl).toBeUndefined();
		const withPhoto = observations.filter(
			(o) => o.product.code !== "111659529",
		);
		expect(withPhoto.length).toBeGreaterThan(0);
		for (const o of withPhoto) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
			expect(o.product.raw).not.toHaveProperty("image");
		}
	});

	test("product.photo: morrisons-ws keeps the prices of a Product with an unusable photo", async () => {
		const { observations, skipped } = await collect({
			transport: answering(
				await editedBody("113240422", (p) => {
					p.image = { src: 42 };
				}),
			),
		});
		expect(skipped).toEqual([]);
		const [first] = of(observations, "113240422");
		expect(first?.kind).toBe("shelf");
		expect(first?.product.imageUrl).toBeUndefined();
	});

	test("collect.uk-daily: morrisons-ws is registered", () => {
		expect(adapterFor("morrisons-ws")).toBe(morrisonsWs);
	});
});

let database: SeededDatabase;
let cardDir: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("morrisons_test");
	const root = await mkdtemp(join(tmpdir(), "basket-morrisons-"));
	cardDir = join(root, "morrisons-ws", "fixtures");
	await mkdir(cardDir, { recursive: true });
	await writeFile(
		join(cardDir, FIXTURE),
		await editedBody("113240422", (p) => {
			p.promotions = [moreCard];
		}),
	);
});

afterAll(async () => {
	if (!testAdminUrl) return;
	await database.drop();
	await rm(resolve(cardDir, "../.."), { recursive: true });
});

describe.skipIf(!testAdminUrl)("morrisons-ws run", () => {
	test("price.card-needs-card: morrisons-ws writes the More Card price as a Card price of a Chain with a Loyalty card", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: morrisonsWs,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir: cardDir },
			routes: noRoutes,
			sleep: async () => {},
		});
		expect(finished.outcome).toBe("ok");
		// 40 Shelf prices, 3 multi-buy Promo prices, 1 Card price.
		expect(finished.pricesSeen).toBe(44);
		expect(finished.requestsByStatus["200"]).toBe(1);

		const morrisons = await chainIdBySlug(database.db, "GB", "morrisons");
		const [owner] = await database.db
			.select()
			.from(chain)
			.where(eq(chain.id, morrisons));
		expect(owner?.loyaltyCardName).toBe("More Card");
		const [milk] = await database.db
			.select()
			.from(product)
			.where(
				and(eq(product.chainId, morrisons), eq(product.code, "113240422")),
			);
		expect(Number(milk?.sizeQuantity)).toBe(2272);
		const rows = await database.db
			.select()
			.from(price)
			.where(eq(price.productId, milk?.id ?? ""));
		expect(rows.map((r) => [r.kind, r.amountMinor, r.storeId]).sort()).toEqual([
			["card", 150, null],
			["shelf", 175, null],
		]);
	});
});
