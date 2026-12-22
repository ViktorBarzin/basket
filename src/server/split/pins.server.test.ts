/**
 * Pinned brands on the test database (split.pinned-brand).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { dueKeys, pinKeys, splitKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { eventually, listenEvents } from "#/test/receipts-data.server";
import { COFFEE_TYPE, seedSplitPrices } from "#/test/split-seed";
import { brandsForType, listPinnedBrands, setPinnedBrand } from "./pins.server";

let database: SeededDatabase;
let coffee: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("split_pins_test");
	coffee = (await seedSplitPrices(database.db)).typeIds[COFFEE_TYPE] ?? "";
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

describe.skipIf(!testAdminUrl)("Pinned brands", () => {
	test("split.pinned-brand: setPinnedBrand sets, replaces and with null removes the pin", async () => {
		expect(await listPinnedBrands(database.db, "pin-a")).toEqual([]);
		await setPinnedBrand(database.db, "pin-a", {
			productTypeId: coffee,
			brand: "  Lavazza ",
		});
		expect(await listPinnedBrands(database.db, "pin-a")).toEqual([
			{ productTypeId: coffee, brand: "Lavazza" },
		]);
		await setPinnedBrand(database.db, "pin-a", {
			productTypeId: coffee,
			brand: "Tesco",
		});
		expect(await listPinnedBrands(database.db, "pin-a")).toEqual([
			{ productTypeId: coffee, brand: "Tesco" },
		]);
		// Another Shopper's pins are their own.
		expect(await listPinnedBrands(database.db, "pin-b")).toEqual([]);
		await setPinnedBrand(database.db, "pin-a", {
			productTypeId: coffee,
			brand: null,
		});
		expect(await listPinnedBrands(database.db, "pin-a")).toEqual([]);
	});

	test("split.pinned-brand: brandsForType lists the brands seen for the type in the Country", async () => {
		expect(
			await brandsForType(database.db, {
				productTypeId: coffee,
				country: "GB",
			}),
		).toEqual(["Alcafe", "Lavazza", "Tesco"]);
		expect(
			await brandsForType(database.db, {
				productTypeId: coffee,
				country: "BG",
			}),
		).toEqual([]);
	});

	test("split.pinned-brand: a pin write publishes dueKeys.all and splitKeys.all to the owner's sub", async () => {
		// splitKeys and the brand lists sit under dueKeys, so one key reaches all three.
		expect(splitKeys.all.slice(0, dueKeys.all.length)).toEqual([
			...dueKeys.all,
		]);
		expect(pinKeys.all.slice(0, dueKeys.all.length)).toEqual([...dueKeys.all]);
		const listen = await listenEvents(database.url);
		try {
			await setPinnedBrand(database.db, "pin-rt", {
				productTypeId: coffee,
				brand: "Lavazza",
			});
			const mine = () => listen.events.filter((e) => e.to === "pin-rt");
			expect(await eventually(() => mine().length === 1)).toBe(true);
			expect(mine()[0]?.event.keys).toEqual([[...dueKeys.all]]);
		} finally {
			await listen.close();
		}
	});
});
