/**
 * The three Glovo stores against their saved store pages (trimmed to a few
 * real tiles and links) and Kaufland's saved fresh-milk category answer,
 * through the fixture transport.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";

import { memoryArchive } from "#/server/collect/archive.server";
import { runSource } from "#/server/collect/run.server";
import { price, product, source } from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { glovoBilla } from "../glovo-billa/index.server";
import { glovoFantastico } from "../glovo-fantastico/index.server";
import { glovoKaufland } from "../glovo-kaufland/index.server";
import { createKzpFileAdapter } from "../kzp-file/index.server";
import { dbLedger } from "../kzp-file/ledger.server";
import {
	categoryTiles,
	cleanName,
	observationsOfTile,
	readStorePage,
	readTile,
} from "./parse.server";

const sources = join(import.meta.dir, "..");
const fixturesOf = (slug: string) => join(sources, slug, "fixtures");

async function storePage(slug: string) {
	const page = readStorePage(
		await readFile(join(fixturesOf(slug), "store.html"), "utf8"),
	);
	if (!page) throw new Error(`no store in ${slug}`);
	return page;
}

describe("glovo parsing", () => {
	test("collect.bg-online-shops: glovo-kaufland's store page names its store, address, city and category links", async () => {
		const page = await storePage("glovo-kaufland");
		expect(page).toMatchObject({
			storeId: "195433",
			addressId: "338048",
			cityCode: "SOF",
		});
		expect(page.categories).toHaveLength(4);
		expect(page.categories[0]).toContain("link=");
		expect(page.categories.some((c) => c.includes("#"))).toBe(false);
		expect(page.tiles).toHaveLength(6);
	});

	test("collect.bg-online-shops: glovo drops the code it appends to a name", () => {
		expect(
			cleanName("Верея Прясно мляко 3% кутия 1L \\ 00400228", "00400228"),
		).toBe("Верея Прясно мляко 3% кутия 1L");
		expect(cleanName("Боровинки 300 г бр / 00107693", "00107693")).toBe(
			"Боровинки 300 г бр",
		);
		expect(
			cleanName("Банани Клас I Произход Еквадор 1Кг-004400", "004400"),
		).toBe("Банани Клас I Произход Еквадор 1Кг");
		expect(
			cleanName("Olympus Прясно мляко 1,5% масленост 1 л 1L \\ ", "00402843"),
		).toBe("Olympus Прясно мляко 1,5% масленост 1 л 1L");
	});

	test("collect.bg-online-shops: glovo-kaufland reads a category's tiles with Kaufland's 8-digit code, the EAN and a promotion", async () => {
		const body: unknown = JSON.parse(
			await readFile(
				join(fixturesOf("glovo-kaufland"), "category-presni-i-uht-mleka.json"),
				"utf8",
			),
		);
		const tiles = categoryTiles(body).map(readTile);
		expect(tiles).toHaveLength(8);
		const sayana = tiles.find((t) => t?.data.externalId === "00036180");
		if (!sayana) throw new Error("fixture lacks 00036180");
		expect(observationsOfTile(sayana)).toEqual([
			expect.objectContaining({
				product: expect.objectContaining({
					code: "00036180",
					name: "Саяна Прясно мляко 3% 1л. 1L",
					ean: "3800226520453",
				}),
				storeKey: null,
				kind: "shelf",
				amountMinor: 184,
			}),
			expect.objectContaining({ kind: "promo", amountMinor: 129 }),
		]);
		const vereya = tiles.find((t) => t?.data.externalId === "00400228");
		if (!vereya) throw new Error("fixture lacks 00400228");
		expect(observationsOfTile(vereya)).toEqual([
			expect.objectContaining({ kind: "shelf", amountMinor: 173 }),
		]);
	});

	test("collect.bg-online-shops: glovo-billa and glovo-fantastico read their store pages", async () => {
		const billa = await storePage("glovo-billa");
		expect(billa).toMatchObject({ storeId: "383248", addressId: "938216" });
		const fantastico = await storePage("glovo-fantastico");
		expect(fantastico).toMatchObject({
			storeId: "306736",
			addressId: "769920",
		});
		const milk = fantastico.tiles
			.map(readTile)
			.find((t) => t?.data.externalId === "002036");
		if (!milk) throw new Error("fixture lacks 002036");
		expect(
			observationsOfTile(milk).map((o) => [o.kind, o.amountMinor]),
		).toEqual([
			["shelf", 178],
			["promo", 139],
		]);
	});

	test.each([
		["glovo-kaufland", "00036180", "pim-glovo/67e45ad6c7cc7173cb9e7b1f.jpg"],
		[
			"glovo-billa",
			"38136923",
			"global-catalog-glovo/nv-global-catalog/xe/921ac50f-cd60-4b05-a72d-3dd2232d787a.png",
		],
		[
			"glovo-fantastico",
			"002036",
			"global-catalog-glovo/nv-global-catalog/xe/cb9a4042-142a-4a8f-be4f-b7a76428f642.png",
		],
	] as const)("product.photo: %s gives each Product its tile's photo from Glovo's image host", async (slug, code, path) => {
		const tiles = (await storePage(slug)).tiles.map(readTile);
		const tile = tiles.find((t) => t?.data.externalId === code);
		if (!tile) throw new Error(`fixture lacks ${code}`);
		const observations = observationsOfTile(tile);
		expect(observations.length).toBeGreaterThan(0);
		for (const o of observations)
			expect(o.product.imageUrl).toBe(`https://glovo.dhmedia.io/image/${path}`);
		const all = tiles.flatMap((t) => (t ? observationsOfTile(t) : []));
		expect(all.every((o) => o.product.imageUrl !== undefined)).toBe(true);
	});

	test("product.photo: glovo reads a category answer's photos and gives none for a tile without one", async () => {
		const body: unknown = JSON.parse(
			await readFile(
				join(fixturesOf("glovo-kaufland"), "category-presni-i-uht-mleka.json"),
				"utf8",
			),
		);
		const tiles = categoryTiles(body).map(readTile);
		const vereya = tiles.find((t) => t?.data.externalId === "00400228");
		if (!vereya) throw new Error("fixture lacks 00400228");
		expect(observationsOfTile(vereya)[0]?.product.imageUrl).toBe(
			"https://glovo.dhmedia.io/image/global-catalog-glovo/nv-global-catalog/xe/0a84a593-8976-40d2-b188-2e2324684391.jpg",
		);
		const bare = readTile({
			type: "PRODUCT_TILE",
			data: { ...vereya.data, imageUrl: undefined },
		});
		if (!bare) throw new Error("a tile without a photo is unreadable");
		expect(observationsOfTile(bare)[0]?.product.imageUrl).toBeUndefined();
		const odd = readTile({
			type: "PRODUCT_TILE",
			data: { ...vereya.data, imageUrl: 42 },
		});
		if (!odd) throw new Error("a tile with an odd photo is unreadable");
		expect(observationsOfTile(odd)[0]?.product.imageUrl).toBeUndefined();
	});
});

describe.skipIf(!testAdminUrl)("glovo runs", () => {
	let database: SeededDatabase;

	beforeAll(async () => {
		database = await seededTestDatabase("glovo");
	});

	afterAll(async () => {
		await database?.drop();
	});

	test.each([
		["glovo-kaufland", glovoKaufland, 4, 13],
		["glovo-billa", glovoBilla, 3, 12],
		["glovo-fantastico", glovoFantastico, 3, 12],
	] as const)("collect.bg-online-shops: %s writes Online prices for the whole Chain and skips categories it cannot read", async (slug, adapter, categories, minPrices) => {
		const finished = await runSource({
			db: database.db,
			adapter,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir: fixturesOf(slug) },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
		const requests = Object.values(finished.requestsByStatus).reduce(
			(a, b) => a + b,
			0,
		);
		expect(requests).toBe(1 + categories);
		expect(finished.pricesSeen).toBeGreaterThanOrEqual(minPrices);
		const rows = await database.db
			.select({ store: price.storeId })
			.from(price)
			.innerJoin(source, eq(source.id, price.sourceId))
			.where(eq(source.slug, slug));
		expect(rows.length).toBe(finished.pricesSeen);
		expect(rows.every((r) => r.store === null)).toBe(true);
	});

	test("collect.bg-online-shops: glovo-kaufland's 8-digit codes join the gov-file Product", async () => {
		const gov = await runSource({
			db: database.db,
			adapter: createKzpFileAdapter({ ledger: () => dbLedger(database.db) }),
			forDate: "2026-12-20",
			mode: { kind: "fixtures", dir: fixturesOf("kzp-file") },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(gov.outcome).toBe("ok");
		const kaufland = await chainIdBySlug(database.db, "BG", "kaufland");
		const rows = await database.db
			.select({
				id: product.id,
				source: source.slug,
				store: price.storeId,
				amount: price.amountMinor,
			})
			.from(product)
			.innerJoin(price, eq(price.productId, product.id))
			.innerJoin(source, eq(source.id, price.sourceId))
			.where(
				and(
					eq(product.chainId, kaufland),
					eq(product.code, "00400228"),
					eq(price.kind, "shelf"),
				),
			);
		expect(new Set(rows.map((r) => r.id)).size).toBe(1);
		const online = rows.filter((r) => r.source === "glovo-kaufland");
		const inStore = rows.filter((r) => r.source === "kzp-file");
		expect(online).toEqual([
			expect.objectContaining({ store: null, amount: 173 }),
		]);
		expect(inStore.length).toBeGreaterThan(0);
		expect(inStore.every((r) => r.store !== null && r.amount === 173)).toBe(
			true,
		);
	});
});
