/**
 * The Due list on the test database (research R8, R9): due types in the
 * usual size, Trips, manual edits, Countries kept apart, items no source
 * prices, and ownership (due.*, rhythm.*, shopper.own-data).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

import { addDays } from "#/lib/dates";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	buy,
	chainId,
	makePrice,
	makeProduct,
	makeReceipt,
	makeStore,
	noon,
	typeId,
} from "#/test/receipts-data.server";
import { productType, trip } from "../db/schema.server";
import { confirmReceipt } from "../receipts/confirm.server";
import { editDue, getDueList, setTripDate } from "./list.server";

const NOW = new Date("2026-12-22T12:00:00Z");
const TODAY = "2026-12-22";
let database: SeededDatabase;
let tescoStore: string;
let kauflandStore: string;
let milkType: string;
let breadType: string;
let eggsType: string;
let bgMilkType: string;
let tescoMilk: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("due_list_test");
	const db = database.db;
	const tesco = await chainId(db, "GB", "tesco");
	tescoStore = await makeStore(db, { chainId: tesco, name: "Tesco Express" });
	kauflandStore = await makeStore(db, {
		chainId: await chainId(db, "BG", "kaufland"),
		name: "Kaufland Mladost",
		city: "Sofia",
	});
	milkType = await typeId(db, "semi-skimmed-milk-2-pints");
	breadType = await typeId(db, "white-bread-800g");
	eggsType = await typeId(db, "free-range-eggs-6");
	bgMilkType = await typeId(db, "fresh-milk-3-1l");
	tescoMilk = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-milk",
		name: "Tesco Semi Skimmed Milk 4 Pints",
		typeId: milkType,
		size: [2272, "ml"],
	});
	// Milk has a current Price in the UK; bread and eggs have none.
	await makePrice(db, {
		productId: tescoMilk,
		sourceSlug: "tesco-xapi",
		amountMinor: 175,
		seenFrom: TODAY,
	});
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

const gb = (owner: string, extra: Partial<Parameters<typeof buy>[1]> = {}) => ({
	ownerSub: owner,
	storeId: tescoStore,
	countryCode: "GB" as const,
	typeId: milkType,
	today: TODAY,
	daysAgo: [35, 29, 21, 14, 7],
	productId: tescoMilk,
	amountMinor: 175,
	...extra,
});

describe.skipIf(!testAdminUrl)("Due list", () => {
	test("due.lists-due-types: milk is on the London Due list, in the usual size", async () => {
		await buy(database.db, gb("due-a"));
		const list = await getDueList(database.db, "due-a", {
			country: "GB",
			now: NOW,
		});
		expect(list.country).toBe("GB");
		expect(list.currency).toBe("GBP");
		const milk = list.items.find((i) => i.type.id === milkType);
		expect(milk?.usualSize).toBe(2272);
		expect(milk?.nextDue).toBe(TODAY);
		expect(milk?.quantity).toBe(1);
		expect(milk?.reason).toBe("rhythm");
	});

	test("rhythm.needs-two-purchases: a type bought once is not on the Due list", async () => {
		await buy(
			database.db,
			gb("due-a", { typeId: breadType, productId: undefined, daysAgo: [10] }),
		);
		const list = await getDueList(database.db, "due-a", {
			country: "GB",
			now: NOW,
		});
		expect(list.items.some((i) => i.type.id === breadType)).toBe(false);
	});

	test("opening the Due list for a Country with no open Trip creates one dated today, and only one", async () => {
		const first = await getDueList(database.db, "due-b", {
			country: "GB",
			now: NOW,
		});
		expect(first.trip?.date).toBe(TODAY);
		const again = await getDueList(database.db, "due-b", {
			country: "GB",
			now: NOW,
		});
		expect(again.trip?.id).toBe(first.trip?.id ?? "");
		const open = await database.db
			.select()
			.from(trip)
			.where(and(eq(trip.ownerSub, "due-b"), eq(trip.status, "open")));
		expect(open.length).toBe(1);
		// Read without creating (agents): no Trip, today's list.
		const peek = await getDueList(database.db, "due-c", {
			country: "GB",
			create: false,
			now: NOW,
		});
		expect(peek.trip).toBeNull();
		expect(peek.date).toBe(TODAY);
	});

	test("setTripDate moves the date and the list follows", async () => {
		await buy(database.db, gb("due-d"));
		const list = await getDueList(database.db, "due-d", {
			country: "GB",
			now: NOW,
		});
		const tripId = list.trip?.id ?? "";
		await setTripDate(database.db, "due-d", tripId, addDays(TODAY, -2));
		const earlier = await getDueList(database.db, "due-d", {
			country: "GB",
			now: NOW,
		});
		expect(earlier.date).toBe(addDays(TODAY, -2));
		expect(earlier.items.some((i) => i.type.id === milkType)).toBe(false);
		await expect(
			setTripDate(database.db, "due-x", tripId, TODAY),
		).rejects.toMatchObject({ status: 404 });
	});

	test("due.manual-edits-kept: an added and a removed type stay so for the Trip, and a later edit of the same type replaces the earlier one", async () => {
		await buy(database.db, gb("due-e"));
		const list = await getDueList(database.db, "due-e", {
			country: "GB",
			now: NOW,
		});
		const tripId = list.trip?.id ?? "";
		await editDue(database.db, "due-e", {
			tripId,
			productTypeId: milkType,
			action: "remove",
		});
		await editDue(database.db, "due-e", {
			tripId,
			productTypeId: eggsType,
			action: "add",
			quantity: 2,
		});
		const edited = await getDueList(database.db, "due-e", {
			country: "GB",
			now: NOW,
		});
		expect(edited.items.some((i) => i.type.id === milkType)).toBe(false);
		const eggs = edited.items.find((i) => i.type.id === eggsType);
		expect(eggs?.quantity).toBe(2);
		expect(eggs?.reason).toBe("added");
		await editDue(database.db, "due-e", {
			tripId,
			productTypeId: milkType,
			action: "add",
			quantity: 3,
		});
		const replaced = await getDueList(database.db, "due-e", {
			country: "GB",
			now: NOW,
		});
		expect(replaced.items.find((i) => i.type.id === milkType)?.quantity).toBe(
			3,
		);
	});

	test("a confirmed Receipt in the Trip's Country dated on or after the Trip date closes the Trip, and the next list opens a new one", async () => {
		const list = await getDueList(database.db, "due-f", {
			country: "GB",
			now: NOW,
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "due-f",
			storeId: tescoStore,
			purchasedAt: noon(TODAY),
			lines: [{ name: "MILK", amountMinor: 175, productId: tescoMilk }],
		});
		await confirmReceipt(database.db, "due-f", r.receiptId);
		const next = await getDueList(database.db, "due-f", {
			country: "GB",
			now: NOW,
		});
		expect(next.trip?.id).not.toBe(list.trip?.id ?? "");
	});

	test("shopper.own-data: Shopper b's Due list never uses Shopper a's Purchases", async () => {
		const list = await getDueList(database.db, "due-nobody", {
			country: "GB",
			now: NOW,
		});
		expect(list.items).toEqual([]);
		await expect(
			editDue(database.db, "due-nobody", {
				tripId:
					(await getDueList(database.db, "due-a", { country: "GB", now: NOW }))
						.trip?.id ?? "",
				productTypeId: milkType,
				action: "remove",
			}),
		).rejects.toMatchObject({ status: 404 });
	});

	test("rhythm.per-shopper-per-country: 3 weeks of London Purchases do not change the Sofia Due list", async () => {
		// Sofia: bread every 14 days, last bought 16 days ago; then 3 weeks in London.
		await buy(database.db, {
			ownerSub: "due-g",
			storeId: kauflandStore,
			countryCode: "BG",
			typeId: breadType,
			today: TODAY,
			daysAgo: [44, 30, 16],
		});
		const sofiaBefore = await getDueList(database.db, "due-g", {
			country: "BG",
			now: NOW,
		});
		await buy(database.db, gb("due-g", { daysAgo: [21, 14, 7] }));
		const sofia = await getDueList(database.db, "due-g", {
			country: "BG",
			now: NOW,
		});
		expect(sofia.items).toEqual(sofiaBefore.items);
		expect(sofia.items.some((i) => i.type.id === milkType)).toBe(false);
		const london = await getDueList(database.db, "due-g", {
			country: "GB",
			now: NOW,
		});
		expect(london.items.some((i) => i.type.id === bgMilkType)).toBe(false);
		expect(london.items.some((i) => i.type.id === milkType)).toBe(true);
	});

	test("due.country-of-trip: with the latest Receipt from a Sofia Store, the Due list opens on BG", async () => {
		await buy(database.db, gb("due-h", { daysAgo: [20, 13] }));
		await buy(database.db, {
			ownerSub: "due-h",
			storeId: kauflandStore,
			countryCode: "BG",
			typeId: bgMilkType,
			today: TODAY,
			daysAgo: [9, 2],
		});
		const list = await getDueList(database.db, "due-h", { now: NOW });
		expect(list.country).toBe("BG");
		expect(list.currency).toBe("EUR");
	});

	test("due.country-of-trip: asking for GB returns the London list and its own Trip", async () => {
		const bg = await getDueList(database.db, "due-h", { now: NOW });
		const london = await getDueList(database.db, "due-h", {
			country: "GB",
			now: NOW,
		});
		expect(london.country).toBe("GB");
		expect(london.trip?.id).not.toBe(bg.trip?.id ?? "");
	});

	test("due.uncompared-items: a due type with no current Price at any Store in the Country shows the last price paid and its Store, with compared false", async () => {
		await buy(
			database.db,
			gb("due-i", {
				typeId: breadType,
				productId: undefined,
				daysAgo: [21, 14, 7],
				amountMinor: 120,
			}),
		);
		const list = await getDueList(database.db, "due-i", {
			country: "GB",
			now: NOW,
		});
		const bread = list.items.find((i) => i.type.id === breadType);
		expect(bread?.compared).toBe(false);
		expect(bread?.lastPaid).toEqual({
			amountMinor: 120,
			day: addDays(TODAY, -7),
			store: { id: tescoStore, name: "Tesco Express" },
		});
	});

	test("due.uncompared-items: a due type with a current Price has compared true and no lastPaid", async () => {
		const list = await getDueList(database.db, "due-a", {
			country: "GB",
			now: NOW,
		});
		const milk = list.items.find((i) => i.type.id === milkType);
		expect(milk?.compared).toBe(true);
		expect(milk?.lastPaid).toBeNull();
	});

	test("due.lists-due-types: a Due list for 50 types answers in under 500 ms", async () => {
		const types = await database.db
			.select({ id: productType.id })
			.from(productType)
			.limit(50);
		for (const t of types)
			await buy(
				database.db,
				gb("due-big", {
					typeId: t.id,
					productId: undefined,
					daysAgo: [21, 14, 7],
				}),
			);
		await getDueList(database.db, "due-big", { country: "GB", now: NOW });
		const started = performance.now();
		const list = await getDueList(database.db, "due-big", {
			country: "GB",
			now: NOW,
		});
		const ms = performance.now() - started;
		expect(list.items.length).toBe(50);
		expect(ms).toBeLessThan(500);
	}, 60_000);
});
