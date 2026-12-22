/**
 * Price intervals through the run engine (TEST_DATABASE_URL): unchanged
 * amounts, changes, snapshot and partial Sources, size changes, and the
 * watched-settlement rule for Stores.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";

import { inBand, sizeOf, unitPriceMinor } from "#/lib/units";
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
import { chain, price, product, store } from "../db/schema.server";
import { chainIdBySlug } from "../db/seed.server";
import type { Observation } from "../sources/types.server";
import { runSource } from "./run.server";

let database: SeededDatabase;
beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("intervals_test");
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

async function collect(
	slug: string,
	forDate: string,
	observations: Observation[],
	coverage: "snapshot" | "partial" = "partial",
) {
	return runSource({
		db: database.db,
		adapter: fakeAdapter(slug, () => yieldAll(observations), { coverage }),
		forDate,
		mode: { kind: "fixtures", dir: "/nonexistent" },
		routes: noRoutes,
		activeTypes: [],
	});
}

async function pricesOf(chainSlug: string, code: string, country = "GB") {
	const chainId = await chainIdBySlug(database.db, country, chainSlug);
	return database.db
		.select({
			amountMinor: price.amountMinor,
			seenFrom: price.seenFrom,
			seenTo: price.seenTo,
			lastSeenOn: price.lastSeenOn,
			productId: price.productId,
			storeId: price.storeId,
		})
		.from(price)
		.innerJoin(product, eq(product.id, price.productId))
		.where(and(eq(product.chainId, chainId), eq(product.code, code)))
		.orderBy(asc(price.seenFrom), asc(price.id));
}

const kzp = (
	code: string,
	amountMinor: number,
	storeKey: string,
	settlementCode: string,
): Observation => ({
	...chainPrice(code, amountMinor, { name: `Мляко ${code} 1 л` }),
	chainKey: "131129282",
	storeKey,
	store: {
		name: storeKey,
		settlementCode,
		city: settlementCode === "68134" ? "София" : "Пловдив",
	},
});

describe.skipIf(!testAdminUrl)("price intervals", () => {
	test("price.history-kept: an unchanged amount opens no row; a change closes the open row the day before and opens a new one", async () => {
		await collect("asda-algolia", "2026-12-01", [chainPrice("iv-1", 100)]);
		const first = await collect("asda-algolia", "2026-12-02", [
			chainPrice("iv-1", 100),
		]);
		expect(first.pricesChanged).toBe(0);
		expect(await pricesOf("asda", "iv-1")).toMatchObject([
			{
				amountMinor: 100,
				seenFrom: "2026-12-01",
				seenTo: null,
				lastSeenOn: "2026-12-02",
			},
		]);
		const changed = await collect("asda-algolia", "2026-12-04", [
			chainPrice("iv-1", 120),
		]);
		expect(changed.pricesChanged).toBe(1);
		expect(await pricesOf("asda", "iv-1")).toMatchObject([
			{ amountMinor: 100, seenFrom: "2026-12-01", seenTo: "2026-12-03" },
			{
				amountMinor: 120,
				seenFrom: "2026-12-04",
				seenTo: null,
				lastSeenOn: "2026-12-04",
			},
		]);
	});

	test("price.history-kept: a partial Source closes nothing for a missing Product and moves last_seen_on", async () => {
		await collect("iceland-algolia", "2026-12-01", [
			chainPrice("p-1", 100),
			chainPrice("p-2", 200),
		]);
		await collect("iceland-algolia", "2026-12-02", [chainPrice("p-1", 100)]);
		expect(await pricesOf("iceland", "p-1")).toMatchObject([
			{ seenTo: null, lastSeenOn: "2026-12-02" },
		]);
		expect(await pricesOf("iceland", "p-2")).toMatchObject([
			{ seenTo: null, lastSeenOn: "2026-12-01" },
		]);
	});

	test("price.history-kept: a snapshot Source closes the rows of Products missing from the day", async () => {
		await collect(
			"kzp-file",
			"2026-12-10",
			[
				kzp("s-1", 150, "Kaufland Sofia 1", "68134"),
				kzp("s-2", 250, "Kaufland Sofia 1", "68134"),
			],
			"snapshot",
		);
		await collect(
			"kzp-file",
			"2026-12-11",
			[kzp("s-1", 150, "Kaufland Sofia 1", "68134")],
			"snapshot",
		);
		expect(await pricesOf("kaufland", "s-1", "BG")).toMatchObject([
			{ amountMinor: 150, seenFrom: "2026-12-10", seenTo: null },
		]);
		expect(await pricesOf("kaufland", "s-2", "BG")).toMatchObject([
			{ amountMinor: 250, seenFrom: "2026-12-10", seenTo: "2026-12-10" },
		]);
	});

	test("an empty snapshot day closes nothing", async () => {
		await collect("kzp-file", "2026-12-12", [], "snapshot");
		expect(await pricesOf("kaufland", "s-1", "BG")).toMatchObject([
			{ seenTo: null },
		]);
	});

	test("price.history-kept: a partial run for an earlier day leaves the newer open row alone", async () => {
		await collect("asda-algolia", "2026-12-21", [chainPrice("iv-past", 150)]);
		const past = await collect("asda-algolia", "2026-12-10", [
			chainPrice("iv-past", 120),
		]);
		expect(past.pricesChanged).toBe(0);
		expect(await pricesOf("asda", "iv-past")).toEqual([
			expect.objectContaining({
				amountMinor: 150,
				seenFrom: "2026-12-21",
				seenTo: null,
				lastSeenOn: "2026-12-21",
			}),
		]);
	});

	test("price.history-kept: a snapshot run for a day before the latest ok Run changes no open row and closes nothing", async () => {
		await collect(
			"kzp-file",
			"2026-12-20",
			[
				kzp("s-1", 150, "Kaufland Sofia 1", "68134"),
				kzp("past-1", 200, "Kaufland Sofia 1", "68134"),
			],
			"snapshot",
		);
		await collect(
			"kzp-file",
			"2026-12-15",
			[
				kzp("past-1", 180, "Kaufland Sofia 1", "68134"),
				kzp("past-2", 300, "Kaufland Sofia 1", "68134"),
			],
			"snapshot",
		);
		expect(await pricesOf("kaufland", "past-1", "BG")).toEqual([
			expect.objectContaining({
				amountMinor: 200,
				seenFrom: "2026-12-20",
				seenTo: null,
			}),
		]);
		// s-1 was missing from the old file, but the newer file listed it.
		expect(await pricesOf("kaufland", "s-1", "BG")).toMatchObject([
			{ amountMinor: 150, seenFrom: "2026-12-10", seenTo: null },
		]);
		// The newer file did not list past-2, so the old file cannot make it current.
		expect(await pricesOf("kaufland", "past-2", "BG")).toMatchObject([
			{ amountMinor: 300, seenFrom: "2026-12-15", seenTo: "2026-12-15" },
		]);
	});

	test("Stores outside a watched settlement are loaded but get no Prices; a Chain is found by its ЕИК", async () => {
		const finished = await collect(
			"kzp-file",
			"2026-12-13",
			[
				kzp("w-1", 150, "Kaufland Sofia 2", "68134"),
				kzp("w-1", 140, "Kaufland Plovdiv 1", "56784"),
				{
					...kzp("n-1", 99, "New Chain Sofia", "68134"),
					chainKey: "999999999",
					chainName: "Нова верига",
				},
			],
			"snapshot",
		);
		expect(finished.pricesSeen).toBe(2);
		const plovdiv = await database.db
			.select()
			.from(store)
			.where(eq(store.externalKey, "Kaufland Plovdiv 1"));
		expect(plovdiv).toHaveLength(1);
		const prices = await pricesOf("kaufland", "w-1", "BG");
		expect(prices).toHaveLength(1);
		expect(prices[0]?.storeId).not.toBe(plovdiv[0]?.id);
		const [created] = await database.db
			.select()
			.from(chain)
			.where(eq(chain.kzpEik, "999999999"));
		expect(created).toMatchObject({ countryCode: "BG", name: "Нова верига" });
	});

	test("price.history-kept: a size change creates a new Product and supersedes the old one, whose Prices keep their unit price", async () => {
		await collect("morrisons-ws", "2026-12-01", [
			chainPrice("sz-1", 110, { name: "Milk 1L" }),
		]);
		await collect("morrisons-ws", "2026-12-02", [
			chainPrice("sz-1", 105, { name: "Milk 900ml" }),
		]);
		const rows = await pricesOf("morrisons", "sz-1");
		expect(rows).toHaveLength(2);
		const [oldPrice, newPrice] = rows;
		expect(oldPrice?.productId).not.toBe(newPrice?.productId);
		expect(oldPrice?.seenTo).toBe("2026-12-01");
		const products = await database.db
			.select()
			.from(product)
			.where(eq(product.code, "sz-1"));
		const old = products.find((p) => p.id === oldPrice?.productId);
		const next = products.find((p) => p.id === newPrice?.productId);
		expect(old?.supersededBy).toBe(next?.id ?? "missing");
		expect(next?.supersededBy).toBeNull();
		expect(unitPriceMinor(110, old ? sizeOf(old) : null)).toBe(110);
		expect(unitPriceMinor(105, next ? sizeOf(next) : null)).toBeCloseTo(
			116.67,
			2,
		);
		expect(
			inBand(next ? sizeOf(next) : null, { unit: "ml", min: 900, max: 1100 }),
		).toBe(true);
	});
});
