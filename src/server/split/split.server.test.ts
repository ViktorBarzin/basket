/**
 * The Split on the test database (research R2 to R4): the seeded 15-item
 * London Trip gives hand-worked case 01, only My stores of the Trip's
 * Country count, held cards and saved settings apply, one snapshot per
 * Trip, `split.opened` per opening, agents read without writing, and a 40
 * item list over 20 Stores answers in time.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TrackParams } from "@viktorbarzin/telemetry/server";
import { eq, sql } from "drizzle-orm";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	COFFEE_TYPE,
	SPLIT_TYPES,
	seedSplit,
	seedSplitLoad,
	UNPRICED_TYPE,
} from "#/test/split-seed";
import { splitSnapshot } from "../db/schema.server";
import { setSplitSettings } from "./my-stores.server";
import { setPinnedBrand } from "./pins.server";
import { openSplit, splitForCountry, splitForTrip } from "./split.server";

let database: SeededDatabase;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("split_build_test");
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

interface Case01 {
	expected: {
		stores: Array<{ id: string; totalMinor: number; items: string[] }>;
		totalMinor: number;
		cheapestSingle: { id: string; totalMinor: number; itemsCompared: number };
		savingMinor: number;
	};
}
const case01 = JSON.parse(
	readFileSync(
		resolve(
			import.meta.dir,
			"../../lib/split-cases/01-fifteen-types-three-stores.json",
		),
		"utf8",
	),
) as Case01;

const noTrack = () => {};

describe.skipIf(!testAdminUrl)("the Split of a Trip", () => {
	test("split.at-most-n: a seeded 15-item London Trip with 3 of My stores matches case 01", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-01",
			myStores: ["A", "B", "C"],
		});
		const view = await splitForTrip(database.db, "split-01", seed.tripId);
		const letterOf = new Map([
			[seed.stores.A, "A"],
			[seed.stores.B, "B"],
			[seed.stores.C, "C"],
		]);
		const slugOf = new Map(view.types.map((t) => [t.id, t.slug]));
		const typeKey = (id: string) => {
			const slugs: readonly string[] = SPLIT_TYPES;
			const n = slugs.indexOf(slugOf.get(id) ?? "");
			return `t${String(n + 1).padStart(2, "0")}`;
		};
		const s = view.split;
		expect(
			s.stores.map((st) => ({
				id: letterOf.get(st.storeId),
				totalMinor: st.totalMinor,
				// The Due list orders items by name; the case by t01 to t15.
				items: st.items.map((i) => typeKey(i.productTypeId)).sort(),
			})),
		).toEqual(case01.expected.stores);
		expect(s.totalMinor).toBe(case01.expected.totalMinor);
		expect(s.cheapestSingle).toEqual({
			storeId: seed.stores.A,
			totalMinor: case01.expected.cheapestSingle.totalMinor,
			itemsCompared: case01.expected.cheapestSingle.itemsCompared,
		});
		expect(s.savingMinor).toBe(case01.expected.savingMinor);
		expect(s.stores.length).toBeLessThanOrEqual(2);
		// Tea bags have no Price anywhere.
		expect(s.unpriced).toEqual([
			{
				productTypeId: seed.typeIds[UNPRICED_TYPE] ?? "",
				reason: "no_fresh_price",
			},
		]);
		// UK Prices are Online, except the Tesco Receipt price for t10.
		const tesco = s.stores.find((st) => st.storeId === seed.stores.A);
		const t10 = tesco?.items.find(
			(i) => i.productTypeId === seed.typeIds["porridge-oats-1kg"],
		);
		expect(t10).toMatchObject({ online: false, costMinor: 275 });
		expect(
			s.stores.flatMap((st) => st.items).filter((i) => i.online),
		).toHaveLength(14);
	});

	test("split.only-my-stores: a Shopper with My stores in London and Sofia gets only London Stores in a London Split", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-sofia",
			myStores: ["A", "B"],
			sofia: true,
		});
		const view = await splitForTrip(database.db, "split-sofia", seed.tripId);
		expect(view.myStores.map((s) => s.id)).toEqual([
			seed.stores.A,
			seed.stores.B,
		]);
		for (const st of view.split.stores)
			expect([seed.stores.A, seed.stores.B]).toContain(st.storeId);
	});

	test("split.max-stores-setting: with no settings row N is 2 and the Minimum saving is 500", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-defaults",
			myStores: ["A", "B", "C"],
		});
		const view = await splitForTrip(database.db, "split-defaults", seed.tripId);
		expect(view.split.maxStores).toBe(2);
		expect(view.split.minSavingMinor).toBe(500);
		expect(view.currency).toBe("GBP");
	});

	test("split.card-price-if-held: getSplit uses the held cards and the saved N and Minimum saving", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-card",
			myStores: ["A", "B", "C"],
			clubcard: true,
		});
		const view = await splitForTrip(database.db, "split-card", seed.tripId);
		// With the Clubcard, Tesco pays 330 for t09: 1985 + 868 = 2853.
		expect(view.split.totalMinor).toBe(2853);
		expect(view.split.cheapestSingle?.totalMinor).toBe(3385);
		const t09 = view.split.stores
			.flatMap((s) => s.items)
			.find((i) => i.productTypeId === seed.typeIds["basmati-rice-1kg"]);
		expect(t09).toMatchObject({ kind: "card", costMinor: 330 });
		// The Nectar price for t13 is not used without a Nectar card.
		const t13 = view.split.stores
			.flatMap((s) => s.items)
			.find((i) => i.productTypeId === seed.typeIds["vegetable-oil-1l"]);
		expect(t13?.kind).toBe("shelf");

		await setSplitSettings(database.db, "split-card", {
			maxStores: 1,
			country: "GB",
			minSavingMinor: 0,
		});
		const one = await splitForTrip(database.db, "split-card", seed.tripId);
		expect(one.split.maxStores).toBe(1);
		expect(one.split.minSavingMinor).toBe(0);
		expect(one.split.stores).toHaveLength(1);
		expect(one.split.totalMinor).toBe(3385);
	});

	test("split.shows-saving: opening the Split twice leaves one split_snapshot row holding the latest result, which the outcome.saving-real live check reads", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-snap",
			myStores: ["A", "B"],
		});
		await openSplit(database.db, "split-snap", seed.tripId, {
			track: noTrack,
		});
		await setSplitSettings(database.db, "split-snap", { maxStores: 1 });
		const second = await openSplit(database.db, "split-snap", seed.tripId, {
			track: noTrack,
		});
		const rows = await database.db
			.select()
			.from(splitSnapshot)
			.where(eq(splitSnapshot.tripId, seed.tripId));
		expect(rows).toHaveLength(1);
		expect(rows[0]?.result).toEqual(second.split);
		expect((rows[0]?.result as { maxStores: number }).maxStores).toBe(1);
	});

	test("split.only-my-stores: another Shopper's Trip id is not found", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-owner",
			myStores: ["A"],
		});
		await expect(
			splitForTrip(database.db, "split-intruder", seed.tripId),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			openSplit(database.db, "split-intruder", seed.tripId, {
				track: noTrack,
			}),
		).rejects.toMatchObject({ status: 404 });
	});

	test("outcome.split-used: each opening tracks split.opened with the Shopper's sub", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-track",
			myStores: ["A", "B", "C"],
		});
		const events: TrackParams[] = [];
		await openSplit(database.db, "split-track", seed.tripId, {
			track: (e) => events.push(e),
		});
		await openSplit(database.db, "split-track", seed.tripId, {
			track: (e) => events.push(e),
		});
		expect(events).toHaveLength(2);
		expect(events[0]).toEqual({
			event: "split.opened",
			userId: "split-track",
			properties: {
				trip_id: seed.tripId,
				country: "GB",
				stores: 2,
				saving_minor: 532,
			},
		});
	});

	test("outcome.split-used: reading the Split, as getSplit does on every refetch, writes no snapshot and tracks nothing", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-read",
			myStores: ["A", "B", "C"],
		});
		const sent: TrackParams[] = [];
		const spy = (e: TrackParams) => sent.push(e);
		for (let i = 0; i < 3; i += 1) {
			const view = await splitForTrip(database.db, "split-read", seed.tripId);
			expect(view.split.totalMinor).toBe(2873);
		}
		const rows = await database.db
			.select()
			.from(splitSnapshot)
			.where(eq(splitSnapshot.tripId, seed.tripId));
		expect(rows).toHaveLength(0);
		expect(sent).toHaveLength(0);
		await openSplit(database.db, "split-read", seed.tripId, { track: spy });
		expect(sent).toHaveLength(1);
	});

	test("agent.tools: splitForCountry computes the Split and writes no snapshot", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-agent",
			myStores: ["A", "B", "C"],
		});
		const view = await splitForCountry(database.db, "split-agent", {
			country: "GB",
		});
		expect(view.trip?.id).toBe(seed.tripId);
		expect(view.split.totalMinor).toBe(2873);
		const rows = await database.db
			.select()
			.from(splitSnapshot)
			.where(eq(splitSnapshot.tripId, seed.tripId));
		expect(rows).toHaveLength(0);
	});

	test("product.photo: each Split item shows its own Product's photo, not its Product type's", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-photos",
			myStores: ["A", "B", "C"],
		});
		await database.db.execute(sql`
			update product set image_url = 'https://cdn.test/split/' || id
			where image_url is null`);
		const view = await splitForTrip(database.db, "split-photos", seed.tripId);
		const items = view.split.stores.flatMap((st) => st.items);
		expect(items.length).toBeGreaterThan(0);
		for (const item of items)
			expect(view.productPhotos[item.productId]).toBe(
				`https://cdn.test/split/${item.productId}`,
			);
		// A Product with no photo shows the placeholder, never its type's photo.
		const [first] = items;
		if (!first) throw new Error("no Split item");
		await database.db.execute(sql`
			update product set image_url = null where id = ${first.productId}`);
		const again = await splitForTrip(database.db, "split-photos", seed.tripId);
		expect(again.productPhotos[first.productId]).toBeUndefined();
	});

	test("split.pinned-brand: getSplit lists a pinned item that no Store sells as unpriced with pinned_brand_not_sold", async () => {
		const seed = await seedSplit(database.db, {
			ownerSub: "split-pin",
			myStores: ["A", "B"],
			coffee: true,
		});
		const coffeeId = seed.typeIds[COFFEE_TYPE] ?? "";
		const coffeeAt = async () =>
			(await splitForTrip(database.db, "split-pin", seed.tripId)).split;
		// Any brand: Alcafe at Aldi, 219.
		const any = await coffeeAt();
		const anyItem = any.stores
			.flatMap((s) => s.items)
			.find((i) => i.productTypeId === coffeeId);
		expect(anyItem?.productName).toBe("Alcafe Ground Coffee 227g");

		await setPinnedBrand(database.db, "split-pin", {
			productTypeId: coffeeId,
			brand: "lavazza ",
		});
		const pinned = await coffeeAt();
		const pinnedItem = pinned.stores
			.flatMap((s) => s.items)
			.find((i) => i.productTypeId === coffeeId);
		expect(pinnedItem).toMatchObject({
			productName: "Lavazza Ground Coffee 227g",
			costMinor: 450,
		});

		await setPinnedBrand(database.db, "split-pin", {
			productTypeId: coffeeId,
			brand: "Illy",
		});
		const none = await coffeeAt();
		expect(none.unpriced).toContainEqual({
			productTypeId: coffeeId,
			reason: "pinned_brand_not_sold",
		});
		expect(
			none.stores
				.flatMap((s) => s.items)
				.some((i) => i.productTypeId === coffeeId),
		).toBe(false);
	});

	test("outcome.split-instant: splitForTrip of a 40-item Trip over 20 Stores with N 5 answers in under 2 s", async () => {
		const { tripId } = await seedSplitLoad(database.db, "split-load");
		await setSplitSettings(database.db, "split-load", { maxStores: 5 });
		const started = performance.now();
		const view = await splitForTrip(database.db, "split-load", tripId);
		const ms = performance.now() - started;
		expect(view.myStores).toHaveLength(20);
		expect(view.types).toHaveLength(40);
		expect(view.split.stores.length).toBeGreaterThan(0);
		expect(ms).toBeLessThan(2000);
	}, 60_000);
});
