/**
 * The seed against a real Postgres (TEST_DATABASE_URL), after the migrations.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asc, eq, isNotNull } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chain,
	country,
	productType,
	source,
	watchedSettlement,
} from "./schema.server";
import { seedCounts, seedDatabase } from "./seed.server";

let database: SeededDatabase;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("seed_test");
});

afterAll(async () => {
	if (!testAdminUrl) return;
	await database.drop();
});

describe.skipIf(!testAdminUrl)("seed", () => {
	test("type.seeded-from-government-list: 101 Product types with kzp_category 1 to 101 and origin seed", async () => {
		const rows = await database.db
			.select()
			.from(productType)
			.where(isNotNull(productType.kzpCategory))
			.orderBy(asc(productType.kzpCategory));
		expect(rows.map((r) => r.kzpCategory)).toEqual(
			Array.from({ length: 101 }, (_, i) => i + 1),
		);
		expect(new Set(rows.map((r) => r.origin))).toEqual(new Set(["seed"]));
		const milk = rows.find((r) => r.kzpCategory === 6);
		expect(milk).toMatchObject({
			slug: "fresh-milk-3-1l",
			nameEn: "fresh milk 3%, 1 L",
			unit: "ml",
			bandMin: 900,
			bandMax: 1100,
		});
		for (const r of rows) {
			expect(r.nameBg.length).toBeGreaterThan(0);
			expect(r.nameEn.length).toBeGreaterThan(0);
			expect(r.bandMin).toBeLessThanOrEqual(r.bandMax);
			expect(r.searchTermsBg.length).toBeGreaterThan(0);
		}
	});

	test("type.seeded-from-government-list: the UK staples exist with uk_staple true", async () => {
		const staples = await database.db
			.select()
			.from(productType)
			.where(eq(productType.ukStaple, true));
		expect(staples.length).toBeGreaterThanOrEqual(55);
		const milk = staples.find((s) => s.slug === "semi-skimmed-milk-2-pints");
		expect(milk).toMatchObject({
			nameEn: "semi-skimmed milk, 2 pints",
			unit: "ml",
			bandMin: 500,
			bandMax: 2500,
		});
		expect(staples.find((s) => s.slug === "butter-250g")).toBeDefined();
		for (const s of staples) expect(s.searchTermsEn.length).toBeGreaterThan(0);
	});

	test("Countries GB and BG, the 11 UK Chains with their Loyalty card names", async () => {
		expect(
			(await database.db.select().from(country).orderBy(asc(country.code))).map(
				(c) => [c.code, c.currency, c.timeZone],
			),
		).toEqual([
			["BG", "EUR", "Europe/Sofia"],
			["GB", "GBP", "Europe/London"],
		]);
		const uk = await database.db
			.select()
			.from(chain)
			.where(eq(chain.countryCode, "GB"));
		expect(uk.map((c) => c.slug).sort()).toEqual(
			[
				"aldi",
				"asda",
				"co-op",
				"iceland",
				"lidl",
				"morrisons",
				"ms",
				"ocado",
				"sainsburys",
				"tesco",
				"waitrose",
			].sort(),
		);
		const cards = Object.fromEntries(
			uk.map((c) => [c.slug, c.loyaltyCardName]),
		);
		expect(cards).toMatchObject({
			tesco: "Clubcard",
			sainsburys: "Nectar",
			morrisons: "More Card",
			lidl: "Lidl Plus",
			asda: null,
		});
	});

	test("one Source row per slug in plan.md, Co-op with no route and kzp-file retiring", async () => {
		const rows = await database.db.select().from(source);
		const bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
		for (const slug of [
			"kzp-file",
			"tesco-xapi",
			"sainsburys-api",
			"sainsburys-cdp",
			"asda-algolia",
			"morrisons-ws",
			"aldi-search",
			"waitrose-content",
			"ocado-cdp",
			"iceland-algolia",
			"co-op",
			"ms-plp",
			"lidl-gb",
			"lidl-gb-leaflet",
			"tmarket-online",
			"ebag",
			"glovo-kaufland",
			"glovo-billa",
			"glovo-fantastico",
			"lidl-bg-offers",
			"receipts-gb",
			"receipts-bg",
		])
			expect(bySlug[slug]).toBeDefined();
		expect(bySlug["co-op"]?.transport).toBe("none");
		expect(bySlug["kzp-file"]).toMatchObject({
			retiredOn: "2027-08-09",
			coverage: "snapshot",
			kind: "in_store",
			chainId: null,
		});
		expect(bySlug["tmarket-online"]).toMatchObject({
			requestDelayMs: 3000,
			transport: "none",
			schedule: null,
		});
		expect(bySlug["receipts-gb"]).toMatchObject({
			kind: "receipt",
			freshnessDays: 14,
		});
		expect(bySlug["lidl-gb-leaflet"]?.kind).toBe("leaflet");
		expect(bySlug["sainsburys-api"]).toMatchObject({
			retiredOn: "2026-12-29",
			schedule: null,
		});
		expect(bySlug["sainsburys-cdp"]?.transport).toBe("browser");
	});

	test("collect.bg-government-file: each Bulgarian Chain carries the ЕИК the government file names it by", async () => {
		const rows = await database.db
			.select()
			.from(chain)
			.where(eq(chain.countryCode, "BG"));
		expect(Object.fromEntries(rows.map((c) => [c.slug, c.kzpEik]))).toEqual({
			kaufland: "131129282",
			lidl: "131071587",
			billa: "130007884",
			fantastico: "206255903",
			"t-market": "131324923",
			ebag: "204786976",
		});
	});

	test("Sofia is a watched settlement", async () => {
		expect(
			(await database.db.select().from(watchedSettlement)).map(
				(w) => w.settlementCode,
			),
		).toEqual(["68134"]);
	});

	test("running the seed twice changes nothing, and keeps a Shopper's edit", async () => {
		const before = await seedCounts(database.db);
		await database.db
			.update(productType)
			.set({ nameEn: "milk, renamed by a Shopper" })
			.where(eq(productType.slug, "fresh-milk-3-1l"));
		await seedDatabase(database.db);
		expect(await seedCounts(database.db)).toEqual(before);
		const [milk] = await database.db
			.select()
			.from(productType)
			.where(eq(productType.slug, "fresh-milk-3-1l"));
		expect(milk?.nameEn).toBe("milk, renamed by a Shopper");
	});
});
