/**
 * lidl-bg-offers against lidl.bg's saved home page (trimmed to its hero
 * block) and one campaign page (trimmed to 8 of its 110 items), through the
 * fixture transport.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";

import { memoryArchive } from "#/server/collect/archive.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import { runSource } from "#/server/collect/run.server";
import { chain, price, product, source } from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import { parserContext } from "#/test/collect-context.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { createKzpFileAdapter } from "../kzp-file/index.server";
import { dbLedger } from "../kzp-file/ledger.server";
import { ianCode, parseLidlData } from "../lidl-gb/parse.server";
import type { Observation } from "../types.server";
import { cookiesOf, currentCampaigns, lidlBgOffers } from "./index.server";
import { gridItems } from "./parse.server";

const fixtures = join(import.meta.dir, "fixtures");

async function items(): Promise<unknown[]> {
	const html = await readFile(
		join(fixtures, "campaign-a10108576.html"),
		"utf8",
	);
	return gridItems(html);
}

/** The Observations of the fixture item with this IAN. */
async function item(ian: string): Promise<Observation[]> {
	for (const value of await items()) {
		const read = parseLidlData(value, {
			timeZone: "Europe/Sofia",
			codeBy: "ian",
		});
		if (read.kind === "ok" && read.observations[0]?.product.code === ian)
			return read.observations;
	}
	throw new Error(`fixture lacks ${ian}`);
}

describe("lidl-bg-offers parsing", () => {
	test("collect.lidl-both-countries: lidl-bg-offers takes the current week's campaigns from the hero block only", async () => {
		const html = await readFile(join(fixtures, "home.html"), "utf8");
		expect(currentCampaigns(html)).toEqual([
			"/c/aktsiya/a10108576",
			"/c/plodove-i-zelenchutsi/a10074998",
		]);
	});

	test("collect.lidl-both-countries: lidl-bg-offers reads every item on a campaign page", async () => {
		const read = (await items()).map((v) =>
			parseLidlData(v, { timeZone: "Europe/Sofia", codeBy: "ian" }),
		);
		expect(read.filter((r) => r.kind === "ok")).toHaveLength(8);
	});

	test("collect.lidl-both-countries: lidl-bg-offers gives a Shelf price in euro cents with the offer's Sofia dates", async () => {
		expect(await item("6008211")).toEqual([
			expect.objectContaining({
				product: expect.objectContaining({
					code: "6008211",
					name: "AIA Прясна цяла пуйка",
					brand: "AIA",
					sizeText: "за kg",
				}),
				storeKey: null,
				kind: "shelf",
				amountMinor: 439,
				validFrom: "2026-12-04",
				validTo: "2026-12-24",
			}),
		]);
	});

	test("collect.lidl-both-countries: lidl-bg-offers reads a discount as a Promo price over the old Shelf price", async () => {
		const flour = await item("7200121");
		expect(flour.map((o) => [o.kind, o.amountMinor])).toEqual([
			["promo", 29],
			["shelf", 59],
		]);
		expect(flour[0]?.validTo).toBe("2026-12-27");
	});

	test("price.card-needs-card: lidl-bg-offers reads a Lidl Plus price as a Card price", async () => {
		const bread = await item("5511000");
		expect(bread.map((o) => [o.kind, o.amountMinor])).toEqual([
			["card", 82],
			["shelf", 165],
		]);
		expect(bread[0]).toMatchObject({
			validFrom: "2026-11-27",
			validTo: "2026-12-27",
		});
	});

	test("collect.lidl-both-countries: lidl-bg-offers pads ians to the gov file's 7-digit Lidl codes", () => {
		expect(ianCode({ productId: 1, ians: ["172241"] })).toBe("0172241");
		expect(ianCode({ productId: 1, ians: ["7207059"] })).toBe("7207059");
		expect(ianCode({ productId: 11, ians: [] })).toBe("lidl-11");
	});

	test("product.photo: lidl-bg-offers gives each offer the photo its item names, on lidl.bg's own host", async () => {
		const fromFixtures = fixtureTransport({
			dir: fixtures,
			key: (req) => lidlBgOffers.fixtureKey(req),
		});
		const observations: Observation[] = [];
		for await (const o of lidlBgOffers.collect({
			...parserContext(),
			http: {
				request: (req) => fromFixtures(req, new AbortController().signal),
			},
			settings: lidlBgOffers.settings.parse({}),
			forDate: "2026-12-21",
			activeTypes: [],
			archive: {
				put: () => Promise.reject(new Error("no archive")),
				get: () => Promise.resolve(null),
			},
			signal: new AbortController().signal,
			skip: () => undefined,
		}))
			observations.push(o);
		const pork = observations.filter((o) => o.product.code === "7207059");
		expect(pork.length).toBeGreaterThan(0);
		for (const o of pork)
			expect(o.product.imageUrl).toBe(
				"https://www.lidl.bg/assets/gcp91ce8708494e4e9ebaff5185e0f8a2c7.png",
			);
		expect(new Set(observations.map((o) => o.product.code)).size).toBe(8);
		expect(
			observations.every((o) =>
				o.product.imageUrl?.startsWith("https://www.lidl.bg/assets/"),
			),
		).toBe(true);
	});

	test("lidl-bg-offers keeps cookies from Set-Cookie", () => {
		expect(
			cookiesOf(
				"a=1; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, b=two; HttpOnly",
			),
		).toEqual({ a: "1", b: "two" });
		expect(cookiesOf(undefined)).toEqual({});
	});
});

describe.skipIf(!testAdminUrl)("lidl-bg-offers runs", () => {
	let database: SeededDatabase;

	beforeAll(async () => {
		database = await seededTestDatabase("lidl_bg");
		// The seed does not set Lidl's ЕИК yet (open issue); the gov file names it 131071587.
		const lidl = await chainIdBySlug(database.db, "BG", "lidl");
		await database.db
			.update(chain)
			.set({ kzpEik: "131071587" })
			.where(eq(chain.id, lidl));
		// The gov file runs at 08:00, the offers at 09:00.
		const gov = await runSource({
			db: database.db,
			adapter: createKzpFileAdapter({ ledger: () => dbLedger(database.db) }),
			forDate: "2026-12-20",
			mode: {
				kind: "fixtures",
				dir: join(import.meta.dir, "..", "kzp-file", "fixtures"),
			},
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(gov.outcome).toBe("ok");
	});

	afterAll(async () => {
		await database?.drop();
	});

	test("collect.lidl-both-countries: lidl-bg-offers writes leaflet Prices for the whole Chain and skips a campaign it cannot read", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: lidlBgOffers,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir: fixtures },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			requestsByStatus: { "200": 2, "404": 1 },
			itemsSkipped: 1,
		});
		const rows = await database.db
			.select({ store: price.storeId, kind: source.kind })
			.from(price)
			.innerJoin(source, eq(source.id, price.sourceId))
			.where(eq(source.slug, "lidl-bg-offers"));
		expect(rows.length).toBe(finished.pricesSeen);
		expect(rows.every((r) => r.store === null && r.kind === "leaflet")).toBe(
			true,
		);
	});

	test("collect.lidl-both-countries: lidl.bg's 7-digit ians are the gov file's Lidl codes, so an offer attaches to the gov-file Product and keeps its seeded type", async () => {
		// Measured 2026-12-21: 12 of 110 campaign items, padded to 7 digits,
		// are Lidl codes in the 2026-12-20 gov file, with matching names
		// ("ПОРЦИЯ СВЕЖЕСТ Свински врат с кост XXL" is "Свински врат с кост XXL").
		const lidl = await chainIdBySlug(database.db, "BG", "lidl");
		const rows = await database.db
			.select({
				id: product.id,
				typeSource: product.typeSource,
				source: source.slug,
			})
			.from(product)
			.innerJoin(price, eq(price.productId, product.id))
			.innerJoin(source, eq(source.id, price.sourceId))
			.where(and(eq(product.chainId, lidl), eq(product.code, "7207059")));
		expect(new Set(rows.map((r) => r.id)).size).toBe(1);
		expect(new Set(rows.map((r) => r.source))).toEqual(
			new Set(["lidl-bg-offers", "kzp-file"]),
		);
		expect(rows[0]?.typeSource).toBe("rule");
	});

	test("product.photo: an offer gives the gov-file Product, which had no photo, the offer's photo", async () => {
		const lidl = await chainIdBySlug(database.db, "BG", "lidl");
		const [row] = await database.db
			.select({ imageUrl: product.imageUrl })
			.from(product)
			.where(
				and(
					eq(product.chainId, lidl),
					eq(product.code, "7207059"),
					isNull(product.supersededBy),
				),
			);
		expect(row?.imageUrl).toBe(
			"https://www.lidl.bg/assets/gcp91ce8708494e4e9ebaff5185e0f8a2c7.png",
		);
	});
});
