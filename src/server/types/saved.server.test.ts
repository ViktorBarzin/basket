/**
 * The saved `types.assign` answer that `bun run seed:fixtures` applies, so a
 * local database from fixtures has typed Products with no Claude call
 * (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainPrice,
	fakeAdapter,
	noRoutes,
	yieldAll,
} from "#/test/fake-adapter.server";
import { runSource } from "../collect/run.server";
import { product, productType } from "../db/schema.server";
import { chainIdBySlug } from "../db/seed.server";
import savedFile from "./fixtures/saved-types.json";
import { applySavedTypes, savedTypes } from "./saved.server";

let database: SeededDatabase;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("saved_types_test");
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

async function collect(names: string[]): Promise<void> {
	await runSource({
		db: database.db,
		adapter: fakeAdapter("morrisons-ws", () =>
			yieldAll(names.map((name) => chainPrice(`saved-${name}`, 100, { name }))),
		),
		forDate: "2026-12-01",
		mode: { kind: "fixtures", dir: "/nonexistent" },
		routes: noRoutes,
		activeTypes: [],
	});
}

async function rowNamed(name: string) {
	const chainId = await chainIdBySlug(database.db, "GB", "morrisons");
	const [row] = await database.db
		.select({ p: product, slug: productType.slug })
		.from(product)
		.leftJoin(productType, eq(productType.id, product.productTypeId))
		.where(and(eq(product.chainId, chainId), eq(product.name, name)));
	if (!row) throw new Error(name);
	return row;
}

test("the shipped saved answer parses and names only seeded Product types", async () => {
	const saved = savedTypes.parse(savedFile);
	expect(Object.keys(saved).sort()).toEqual(["BG", "GB"]);
	if (!testAdminUrl) return;
	const slugs = new Set(
		(
			await database.db.select({ slug: productType.slug }).from(productType)
		).map((t) => t.slug),
	);
	const unknown = Object.values(saved)
		.flatMap((names) => Object.values(names))
		.filter((slug) => !slugs.has(slug));
	expect(unknown).toEqual([]);
});

test("price.size-band: long-life and lactose-free milk get their own Product types, apart from fresh milk", () => {
	const gb = savedTypes.parse(savedFile).GB ?? {};
	const fresh = new Set([
		"semi-skimmed-milk-2-pints",
		"skimmed-milk-2-pints",
		"whole-milk-2-pints",
	]);
	const notFresh = Object.entries(gb).filter(([name]) =>
		/\b(uht|long[ -]life|sterilised|lactofree|lactose|without lactose)\b/i.test(
			name,
		),
	);
	expect(notFresh.length).toBeGreaterThan(10);
	expect(notFresh.filter(([, slug]) => fresh.has(slug))).toEqual([]);
	expect(gb["EVERYDAY ESSENTIALS Semi Skimmed UHT Milk"]).toBe(
		"long-life-semi-skimmed-milk-1l",
	);
	expect(gb["COWBELLE Lactose Free Semi-skimmed Milk Drink 1 Litre"]).toBe(
		"lactose-free-semi-skimmed-milk-1l",
	);
	expect(gb["ASDA British Milk Semi Skimmed 2 Pints"]).toBe(
		"semi-skimmed-milk-2-pints",
	);
});

describe.skipIf(!testAdminUrl)("applySavedTypes", () => {
	test("types the Products the saved answer names, marks them assigned, and leaves the rest waiting", async () => {
		await collect(["Saved Whole Milk 2 Pints", "Saved Handwash 250ml"]);
		const typed = await applySavedTypes(database.db, {
			GB: { "Saved Whole Milk 2 Pints": "whole-milk-2-pints" },
		});
		expect(typed).toBe(1);
		const milk = await rowNamed("Saved Whole Milk 2 Pints");
		expect(milk.slug).toBe("whole-milk-2-pints");
		expect(milk.p.typeSource).toBe("claude");
		expect(milk.p.typeAssignedAt).toBeInstanceOf(Date);
		const other = await rowNamed("Saved Handwash 250ml");
		expect(other.p.productTypeId).toBeNull();
		expect(other.p.typeAssignedAt).toBeNull();
	});

	test("type.correction-sticks: never overwrites a Shopper's type", async () => {
		await collect(["Saved Shopper Milk 1L"]);
		const chainId = await chainIdBySlug(database.db, "GB", "morrisons");
		await database.db
			.update(product)
			.set({ typeSource: "shopper" })
			.where(
				and(
					eq(product.chainId, chainId),
					eq(product.name, "Saved Shopper Milk 1L"),
				),
			);
		const typed = await applySavedTypes(database.db, {
			GB: { "Saved Shopper Milk 1L": "whole-milk-2-pints" },
		});
		expect(typed).toBe(0);
		const row = await rowNamed("Saved Shopper Milk 1L");
		expect(row.p).toMatchObject({ typeSource: "shopper", productTypeId: null });
	});

	test("a name in another Country's list is left alone", async () => {
		await collect(["Saved Skimmed Milk 2 Pints"]);
		const typed = await applySavedTypes(database.db, {
			BG: { "Saved Skimmed Milk 2 Pints": "fresh-milk-3-1l" },
		});
		expect(typed).toBe(0);
	});

	test("an unknown Product type slug fails loudly", async () => {
		await expect(
			applySavedTypes(database.db, { GB: { Anything: "no-such-type" } }),
		).rejects.toThrow("no-such-type");
	});
});
