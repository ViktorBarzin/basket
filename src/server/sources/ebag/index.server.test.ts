/**
 * eBag against one saved page of its web app's category JSON
 * (fixtures/category-1608-page-1.json, fresh milk), through the fixture
 * transport. The page is trimmed to 8 of its 20 products; `count` and
 * `next` are as captured, so page 2 answers 404 here.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";

import { memoryArchive } from "#/server/collect/archive.server";
import { runSource } from "#/server/collect/run.server";
import { chain, price, product, source } from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { createKzpFileAdapter } from "../kzp-file/index.server";
import { dbLedger } from "../kzp-file/ledger.server";
import {
	ebag,
	observationsOfProduct,
	parsePage,
	promoDates,
} from "./index.server";

const fixtures = join(import.meta.dir, "fixtures");

async function page() {
	return parsePage(
		JSON.parse(
			await readFile(join(fixtures, "category-1608-page-1.json"), "utf8"),
		),
	);
}

describe("ebag parsing", () => {
	test("collect.bg-online-shops: ebag reads a category page with its next page", async () => {
		const p = await page();
		expect(p.count).toBe(24);
		expect(p.next).toBe("https://ebag.bg/categories/1608/products/json?page=2");
		expect(p.results).toHaveLength(8);
	});

	test("collect.bg-online-shops: ebag gives a Shelf price and a dated Promo price in euro cents, for the whole Chain", async () => {
		const p = await page();
		const vereya2l = p.results.find((r) => r.id === 635267);
		if (!vereya2l) throw new Error("fixture lacks 635267");
		expect(observationsOfProduct(vereya2l)).toEqual([
			expect.objectContaining({
				product: expect.objectContaining({
					code: "922400",
					name: "Прясно Мляко Верея 3%",
					brand: "Верея",
					sizeText: "2 л",
				}),
				storeKey: null,
				kind: "shelf",
				amountMinor: 340,
			}),
			expect.objectContaining({
				kind: "promo",
				amountMinor: 255,
				validFrom: "2026-12-17",
				validTo: "2026-12-23",
			}),
		]);
		const plain = p.results.find((r) => r.id === 635266);
		if (!plain) throw new Error("fixture lacks 635266");
		expect(observationsOfProduct(plain)).toEqual([
			expect.objectContaining({ kind: "shelf", amountMinor: 173 }),
		]);
	});

	test("collect.bg-online-shops: ebag reads promo periods and ignores anything else", () => {
		expect(promoDates("17/12/2026 - 23/12/2026")).toEqual({
			validFrom: "2026-12-17",
			validTo: "2026-12-23",
		});
		expect(promoDates(null)).toEqual({});
		expect(promoDates("soon")).toEqual({});
	});

	test("product.photo: ebag gives each Product the 200 px photo its main image id names", async () => {
		const p = await page();
		const vereya2l = p.results.find((r) => r.id === 635267);
		if (!vereya2l) throw new Error("fixture lacks 635267");
		const [shelf, promo] = observationsOfProduct(vereya2l);
		expect(shelf?.product.imageUrl).toBe(
			"https://ebag.bg/products/images/175298/200/webp",
		);
		expect(promo?.product.imageUrl).toBe(shelf?.product.imageUrl);
		const photos = p.results.map(
			(r) => observationsOfProduct(r)[0]?.product.imageUrl,
		);
		expect(photos.every((u) => u?.startsWith("https://ebag.bg/"))).toBe(true);
	});

	test("product.photo: ebag gives no photo when a product names no main image", async () => {
		const p = await page();
		const first = p.results[0];
		if (!first) throw new Error("empty fixture");
		const bare = { ...first, main_image_id: null };
		expect(observationsOfProduct(bare)[0]?.product.imageUrl).toBeUndefined();
		const odd = parsePage({
			count: 1,
			next: null,
			results: [
				{ id: 1, name: "Мляко", price_eur: "1.00", main_image_id: "x" },
			],
		});
		expect(odd.unreadable).toBe(0);
		expect(
			observationsOfProduct(odd.results[0] ?? first)[0]?.product.imageUrl,
		).toBeUndefined();
	});
});

describe.skipIf(!testAdminUrl)("ebag runs", () => {
	let database: SeededDatabase;

	beforeAll(async () => {
		database = await seededTestDatabase("ebag");
	});

	afterAll(async () => {
		await database?.drop();
	});

	test("collect.bg-online-shops: ebag writes Prices with no Store, skips a category page it cannot read and keeps the eBag code", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: ebag,
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir: fixtures },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
		// 8 shelf prices and 4 promo prices from page 1 of fresh milk.
		expect(finished.pricesSeen).toBe(12);
		// Page 2 and every other configured category answer 404 here.
		expect(finished.requestsByStatus["200"]).toBe(1);
		expect(finished.itemsSkipped).toBe(finished.requestsByStatus["404"] ?? 0);
		const ebagChain = await chainIdBySlug(database.db, "BG", "ebag");
		const rows = await database.db
			.select({
				store: price.storeId,
				kind: price.kind,
				amount: price.amountMinor,
			})
			.from(price)
			.innerJoin(product, eq(product.id, price.productId))
			.where(and(eq(product.chainId, ebagChain), eq(product.code, "922399")));
		expect(rows).toEqual([{ store: null, kind: "shelf", amount: 173 }]);
	});

	test("collect.bg-online-shops: ebag's product_code is the gov file's eBag code, so with eBag's ЕИК on its Chain both Sources price one Product", async () => {
		const ebagChain = await chainIdBySlug(database.db, "BG", "ebag");
		// The seed does not set eBag's ЕИК yet (open issue); the gov file names it 204786976.
		await database.db
			.update(chain)
			.set({ kzpEik: "204786976" })
			.where(eq(chain.id, ebagChain));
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
		const rows = await database.db
			.select({ id: product.id, source: source.slug, store: price.storeId })
			.from(product)
			.innerJoin(price, eq(price.productId, product.id))
			.innerJoin(source, eq(source.id, price.sourceId))
			.where(and(eq(product.chainId, ebagChain), eq(product.code, "922399")));
		expect(new Set(rows.map((r) => r.id)).size).toBe(1);
		expect(rows.map((r) => r.source).sort()).toEqual(["ebag", "kzp-file"]);
		expect(rows.find((r) => r.source === "ebag")?.store).toBeNull();
		expect(rows.find((r) => r.source === "kzp-file")?.store).not.toBeNull();
	});

	test("product.photo: an ebag run stores the photo, and the government file, which has none, keeps it", async () => {
		const ebagChain = await chainIdBySlug(database.db, "BG", "ebag");
		const [row] = await database.db
			.select({ imageUrl: product.imageUrl })
			.from(product)
			.where(
				and(
					eq(product.chainId, ebagChain),
					eq(product.code, "922399"),
					isNull(product.supersededBy),
				),
			);
		expect(row?.imageUrl).toBe(
			"https://ebag.bg/products/images/175297/200/webp",
		);
	});
});
