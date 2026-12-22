import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { eq } from "drizzle-orm";

import { app } from "#/app.config";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { listCategories, moveTypeCategory } from "./categories.server";
import {
	category,
	categoryMove,
	OTHER_CATEGORY_ID,
	productType,
} from "./db/schema.server";
import { seedTypes } from "./db/seed.server";

let database: SeededDatabase;
let listen: SQL;
const events: { to: string | null; event: { keys: unknown[] } }[] = [];

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("categories_test");
	listen = new SQL({ url: database.url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload)),
	);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listen?.close();
	await database?.drop();
});

async function typeBySlug(slug: string) {
	const [row] = await database.db
		.select()
		.from(productType)
		.where(eq(productType.slug, slug));
	if (!row) throw new Error(`no type ${slug}`);
	return row;
}

describe.skipIf(!testAdminUrl)("Categories", () => {
	test("category.every-type-has-one: the migration seeds the 12 Categories and the fixed other id", async () => {
		const rows = await database.db.select().from(category);
		expect(rows.map((r) => r.slug).sort()).toEqual([
			"baby",
			"bakery",
			"dairy-eggs",
			"drinks",
			"frozen",
			"fruit-veg",
			"household",
			"meat-fish",
			"other",
			"pantry",
			"personal-care",
			"snacks-sweets",
		]);
		expect(rows.find((r) => r.slug === "other")?.id).toBe(OTHER_CATEGORY_ID);
		expect(rows.every((r) => r.nameBg.length > 0 && r.nameEn.length > 0)).toBe(
			true,
		);
	});

	test("category.every-type-has-one: a Product type inserted without a Category lands in other", async () => {
		const [row] = await database.db
			.insert(productType)
			.values({
				slug: "test-no-category",
				nameEn: "test type",
				nameBg: "тест",
				unit: "g",
				bandMin: 1,
				bandMax: 2,
				origin: "claude",
			})
			.returning();
		expect(row?.categoryId).toBe(OTHER_CATEGORY_ID);
	});

	test("category.every-type-has-one: every seeded type has the Category its seed file names", async () => {
		const categories = await database.db.select().from(category);
		const slugOf = new Map(categories.map((c) => [c.id, c.slug]));
		const types = await database.db.select().from(productType);
		const bySlug = new Map(
			types.map((t) => [t.slug, slugOf.get(t.categoryId)]),
		);
		for (const seed of seedTypes())
			expect(bySlug.get(seed.slug)).toBe(seed.category);
		const listed = await listCategories(database.db);
		const dairy = listed.find((c) => c.slug === "dairy-eggs");
		expect(dairy?.types.map((t) => t.slug)).toContain("butter-250g");
	});

	test("category.every-type-has-one: moving a type writes category_move and the new category in one transaction, and publishes to null", async () => {
		events.length = 0;
		const oat = await typeBySlug("oat-drink-1l");
		const moved = await moveTypeCategory(database.db, {
			typeId: oat.id,
			category: "dairy-eggs",
			shopperSub: "shopper-1",
		});
		expect(moved).toEqual({ typeId: oat.id, category: "dairy-eggs" });
		const after = await typeBySlug("oat-drink-1l");
		const [dairy] = await database.db
			.select()
			.from(category)
			.where(eq(category.slug, "dairy-eggs"));
		expect(after.categoryId).toBe(dairy?.id ?? "");
		const moves = await database.db
			.select()
			.from(categoryMove)
			.where(eq(categoryMove.productTypeId, oat.id));
		expect(moves).toHaveLength(1);
		expect(moves[0]).toMatchObject({
			fromCategoryId: oat.categoryId,
			toCategoryId: dairy?.id,
			shopperSub: "shopper-1",
		});
		await Bun.sleep(200);
		expect(events.find((e) => e.to === null)?.event.keys).toEqual([
			["categories"],
			["types"],
			["prices", "index"],
		]);
	});

	test("category.every-type-has-one: a move to the same Category or to an unknown slug is refused", async () => {
		const butter = await typeBySlug("butter-250g");
		await expect(
			moveTypeCategory(database.db, {
				typeId: butter.id,
				category: "dairy-eggs",
				shopperSub: "shopper-1",
			}),
		).rejects.toMatchObject({ code: "same_category" });
		await expect(
			moveTypeCategory(database.db, {
				typeId: butter.id,
				category: "no-such",
				shopperSub: "shopper-1",
			}),
		).rejects.toMatchObject({ code: "unknown_category" });
		expect((await typeBySlug("butter-250g")).categoryId).toBe(
			butter.categoryId,
		);
	});
});
