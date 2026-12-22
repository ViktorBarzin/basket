/**
 * outcome.explore-fast on the R5 bulk set (src/test/explore-data.ts): about
 * 400,000 open Sofia Prices and 20,000 UK Prices. Each of the 10 set
 * questions, a change of question 4's kinds filter and a grouped View over
 * about 100,000 Prices must answer in under 1 s. The index reads what
 * `index.refresh` computed, as it does in production. Each View runs once
 * to warm the cache, as the page's earlier answer does, then is timed.
 * The Product type photos (explore.photos) are part of each timed answer.
 * In Sofia no Chain's best Product has a photo, as with the gov file, so
 * each type's photo comes from a dearer Product.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import type { GroupRow } from "#/lib/explore-rows";
import { type ViewInput, ViewSchema } from "#/lib/view";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	type BulkCounts,
	buildBulkPrices,
	buildExploreFixture,
	type ExploreFixture,
} from "#/test/explore-data";
import { type Question, questions } from "#/test/questions";
import type { Shopper } from "../agent/shopper.server";
import { typePhotos } from "../prices/photos.server";
import { searchTypes } from "../prices/types.server";
import { refreshIndex } from "./refresh.server";
import { runView } from "./run-view.server";

const LIMIT_MS = 1000;

let database: SeededDatabase;
let fixture: ExploreFixture;
let bulk: BulkCounts;

const shopper: Shopper = {
	sub: "shopper-speed",
	username: "speed@example.com",
	via: "session",
	linked: false,
	ownData: true,
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("explore_speed_test");
	fixture = await buildExploreFixture(database.db);
	bulk = await buildBulkPrices(database.db);
	await refreshIndex(database.db, "GB", fixture.gbToday);
	await refreshIndex(database.db, "BG", fixture.bgToday);
}, 240_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await database?.drop();
});

/** Runs the View once to warm, then returns the timed run's milliseconds. */
async function timed(view: ViewInput) {
	const parsed = ViewSchema.parse(view);
	await runView(database.db, shopper, parsed);
	const start = performance.now();
	const answer = await runView(database.db, shopper, parsed);
	return { ms: performance.now() - start, answer };
}

const qs = (): Question[] =>
	questions({ gb: fixture.gbToday, bg: fixture.bgToday });
const question = (n: number): Question => {
	const found = qs().find((x) => x.n === n);
	if (!found) throw new Error(`no question ${n}`);
	return found;
};

describe.skipIf(!testAdminUrl)("Explore speed on the bulk set", () => {
	test("outcome.explore-fast: the bulk set holds about 400,000 BG and 20,000 UK Prices", () => {
		expect(bulk.bg).toBeGreaterThanOrEqual(390_000);
		expect(bulk.gb).toBeGreaterThanOrEqual(19_000);
	});

	for (let n = 1; n <= 10; n++) {
		test(`outcome.explore-fast: question ${n} answers in under 1 s`, async () => {
			const q = question(n);
			const { ms, answer } = await timed(q.view);
			expect(answer.show).toBe(q.view.show ?? "index");
			expect(ms).toBeLessThan(LIMIT_MS);
		});
	}

	test("outcome.explore-fast: changing the kinds filter of question 4 answers in under 1 s", async () => {
		const q4 = question(4).view;
		await timed(q4);
		const start = performance.now();
		const answer = await runView(
			database.db,
			shopper,
			ViewSchema.parse({ ...q4, kinds: ["shelf", "promo"] }),
		);
		const ms = performance.now() - start;
		expect(answer.rows.length).toBeGreaterThan(0);
		expect(ms).toBeLessThan(LIMIT_MS);
	});

	// The first 25 gov-file Product types hold about 100,000 bulk Prices.
	const bulkTypes = async (limit = 25) =>
		(
			(await database.db.execute(sql`
				select slug from product_type where kzp_category is not null
				order by slug limit ${limit}`)) as unknown as Array<{ slug: string }>
		).map((r) => r.slug);

	test("outcome.explore-fast: a 100,000-Price grouped view answers in under 1 s", async () => {
		const types = await bulkTypes();
		const view: ViewInput = {
			show: "groups",
			countries: ["BG"],
			types,
			groupBy: ["chain", "type"],
			sort: [{ by: "median", dir: "asc" }],
			pageSize: 500,
		};
		const { ms, answer } = await timed(view);
		const rows = answer.rows as GroupRow[];
		const prices = rows.reduce((sum, r) => sum + r.count, 0);
		expect(prices).toBeGreaterThanOrEqual(90_000);
		expect(prices).toBeLessThanOrEqual(110_000);
		expect(ms).toBeLessThan(LIMIT_MS);
	});

	test("explore.photos: the 100,000-Price view grouped by Product type shows each type's photo in under 1 s", async () => {
		const { ms, answer } = await timed({
			show: "groups",
			countries: ["BG"],
			types: await bulkTypes(),
			groupBy: ["type"],
			pageSize: 500,
		});
		const rows = answer.rows as GroupRow[];
		expect(rows.length).toBe(25);
		for (const row of rows) expect(row.imageUrl).toStartWith("https://");
		expect(ms).toBeLessThan(LIMIT_MS);
	});

	test("explore.photos: the photos of 50 Product types are found in under 100 ms", async () => {
		const slugs = await bulkTypes(50);
		const ask = () =>
			typePhotos(database.db, { country: "BG", slugs, day: fixture.bgToday });
		await ask();
		const start = performance.now();
		const photos = await ask();
		const ms = performance.now() - start;
		expect(photos.length).toBe(50);
		expect(ms).toBeLessThan(100);
	});

	test("explore.photos: the type picker answers a keystroke, photos included, in under 100 ms", async () => {
		const ask = () => searchTypes(database.db, { country: "BG", q: "" });
		await ask();
		const start = performance.now();
		const types = await ask();
		const ms = performance.now() - start;
		expect(types.some((t) => t.imageUrl?.startsWith("https://"))).toBe(true);
		expect(ms).toBeLessThan(100);
	});
});
