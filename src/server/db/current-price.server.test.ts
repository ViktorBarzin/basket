/**
 * `price_status`, `current_price` and `type_best` for a day in the past
 * (TEST_DATABASE_URL): a Price first seen after the asked day was not the
 * price on that day, so none of them may return it for that day.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { price, product, productType } from "./schema.server";
import { chainIdBySlug, sourceIdBySlug } from "./seed.server";

let database: SeededDatabase;
let typeId = "";
let priceId = 0;

const SEEN_FROM = "2026-12-02";
const LAST_SEEN = "2026-12-21";

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("current_price_test");
	const [type] = await database.db
		.insert(productType)
		.values({
			slug: "past-day-milk",
			nameEn: "past day milk",
			nameBg: "мляко",
			unit: "ml",
			bandMin: 1000,
			bandMax: 2000,
			origin: "seed",
		})
		.returning();
	if (!type) throw new Error("no type");
	typeId = type.id;
	const [item] = await database.db
		.insert(product)
		.values({
			chainId: await chainIdBySlug(database.db, "GB", "aldi"),
			code: "past-day-1",
			name: "Milk 2L",
			sizeQuantity: 2000,
			sizeUnit: "ml",
			productTypeId: typeId,
			typeSource: "claude",
		})
		.returning();
	if (!item) throw new Error("no product");
	const [row] = await database.db
		.insert(price)
		.values({
			productId: item.id,
			sourceId: await sourceIdBySlug(database.db, "aldi-search"),
			kind: "shelf",
			amountMinor: 150,
			seenFrom: SEEN_FROM,
			lastSeenOn: LAST_SEEN,
		})
		.returning({ id: price.id });
	if (!row) throw new Error("no price");
	priceId = row.id;
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

async function statusOn(day: string, fn: "price_status" | "current_price") {
	const from =
		fn === "price_status"
			? sql`price_status(${day}::date, ${day}::date)`
			: sql`current_price(${day}::date, ${day}::date)`;
	return (await database.db.execute(
		sql`select price_id::int as price_id from ${from} where price_id = ${priceId}`,
	)) as unknown as Array<{ price_id: number }>;
}

async function typeBestOn(day: string) {
	return (await database.db.execute(sql`
		select best_unit_no_card from type_best('GB', ${day}::date, null)
		where product_type_id = ${typeId}`)) as unknown as Array<{
		best_unit_no_card: string | number | null;
	}>;
}

describe.skipIf(!testAdminUrl)("current Price on a past day", () => {
	test("outcome.no-stale-as-current: a Price first seen after the asked day is not current on it", async () => {
		expect(await statusOn("2026-01-01", "price_status")).toEqual([]);
		expect(await statusOn("2026-01-01", "current_price")).toEqual([]);
		expect(await statusOn("2026-12-01", "current_price")).toEqual([]);
	});

	test("outcome.no-stale-as-current: a Price seen from the asked day on is current on it", async () => {
		expect(await statusOn(SEEN_FROM, "current_price")).toEqual([
			{ price_id: priceId },
		]);
		expect(await statusOn("2026-12-10", "current_price")).toEqual([
			{ price_id: priceId },
		]);
		expect(await statusOn(LAST_SEEN, "current_price")).toEqual([
			{ price_id: priceId },
		]);
	});

	test("outcome.no-stale-as-current: the Price index for a day before any Price has no best price", async () => {
		expect(await typeBestOn("2026-01-01")).toEqual([]);
		const later = await typeBestOn("2026-12-10");
		expect(later.map((r) => Number(r.best_unit_no_card))).toEqual([75]);
	});
});
