/**
 * The `purchase` view (data-model.md "purchase (view)"): one row per item
 * line of a confirmed Receipt, typed through its Product or directly, sized
 * in the type's unit, dated in the Country's time zone.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainId,
	makeProduct,
	makeReceipt,
	makeStore,
	typeId,
} from "#/test/receipts-data.server";
import { purchase } from "../db/schema.server";
import { confirmReceipt } from "../receipts/confirm.server";

let database: SeededDatabase;
let tesco: string;
let storeId: string;
let kauflandStore: string;
let milkType: string;
let bananaType: string;
let breadType: string;
let tescoMilk: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_purchase_test");
	const db = database.db;
	tesco = await chainId(db, "GB", "tesco");
	storeId = await makeStore(db, { chainId: tesco, name: "Tesco Express" });
	kauflandStore = await makeStore(db, {
		chainId: await chainId(db, "BG", "kaufland"),
		name: "Kaufland Mladost",
		city: "Sofia",
	});
	milkType = await typeId(db, "semi-skimmed-milk-2-pints");
	bananaType = await typeId(db, "bananas-loose-uk");
	breadType = await typeId(db, "white-bread-800g");
	tescoMilk = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-milk",
		name: "Tesco Semi Skimmed Milk 4 Pints",
		typeId: milkType,
		size: [2272, "ml"],
	});
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

async function rowsOf(owner: string) {
	return database.db
		.select()
		.from(purchase)
		.where(eq(purchase.ownerSub, owner));
}

describe.skipIf(!testAdminUrl)("purchase view", () => {
	test("receipt.discount-lines: discount and deposit lines are not Purchases", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "buy-a",
			storeId,
			purchasedAt: new Date("2026-12-20T12:00:00Z"),
			lines: [
				{ name: "MILK", amountMinor: 175, productId: tescoMilk },
				{
					name: "CLUBCARD SAVING",
					amountMinor: -30,
					kind: "discount",
					adjusts: 0,
				},
				{ name: "BOTTLE DEPOSIT", amountMinor: 20, kind: "deposit" },
			],
		});
		await confirmReceipt(database.db, "buy-a", r.receiptId);
		const rows = await rowsOf("buy-a");
		expect(rows.length).toBe(1);
		expect(rows[0]?.receiptLineId).toBe(r.lineIds[0] ?? "");
		expect(rows[0]?.effectiveAmountMinor).toBe(145);
	});

	test("receipt.no-duplicates: lines of a duplicate Receipt never appear", async () => {
		const spec = {
			ownerSub: "buy-b",
			storeId,
			purchasedAt: new Date("2026-12-20T12:00:00Z"),
			totalMinor: 175,
			lines: [{ name: "MILK", amountMinor: 175, productId: tescoMilk }],
		};
		const first = await makeReceipt(database.db, spec);
		const second = await makeReceipt(database.db, spec);
		await confirmReceipt(database.db, "buy-b", first.receiptId);
		await confirmReceipt(database.db, "buy-b", second.receiptId);
		const rows = await rowsOf("buy-b");
		expect(rows.map((r) => r.receiptId)).toEqual([first.receiptId]);
	});

	test("product_type_id is the Product's type, else the line's; size_in_type_unit is the Product's size times quantity, or the weight for kg lines", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "buy-c",
			storeId,
			purchasedAt: new Date("2026-12-20T12:00:00Z"),
			lines: [
				{ name: "MILK", amountMinor: 350, quantity: 2, productId: tescoMilk },
				{
					name: "LOOSE BANANAS",
					amountMinor: 82,
					quantity: 0.82,
					quantityUnit: "kg",
					productTypeId: bananaType,
				},
				{ name: "BAKERY LOAF", amountMinor: 120, productTypeId: breadType },
			],
		});
		await confirmReceipt(database.db, "buy-c", r.receiptId);
		const rows = await rowsOf("buy-c");
		const byLine = new Map(rows.map((row) => [row.receiptLineId, row]));
		const milk = byLine.get(r.lineIds[0] ?? "");
		expect(milk?.productTypeId).toBe(milkType);
		expect(Number(milk?.sizeInTypeUnit)).toBe(4544);
		expect(Number(milk?.packs)).toBe(2);
		const bananas = byLine.get(r.lineIds[1] ?? "");
		expect(bananas?.productTypeId).toBe(bananaType);
		expect(Number(bananas?.sizeInTypeUnit)).toBe(820);
		expect(Number(bananas?.packs)).toBe(1);
		const loaf = byLine.get(r.lineIds[2] ?? "");
		expect(loaf?.productTypeId).toBe(breadType);
		expect(loaf?.sizeInTypeUnit).toBeNull();
	});

	test("purchased_on is the date in the Country's time zone", async () => {
		// 23:30 UTC on 20 December is already 21 December in Sofia.
		const r = await makeReceipt(database.db, {
			ownerSub: "buy-d",
			storeId: kauflandStore,
			purchasedAt: new Date("2026-12-20T23:30:00Z"),
			lines: [{ name: "ХЛЯБ", amountMinor: 79, productTypeId: breadType }],
		});
		await confirmReceipt(database.db, "buy-d", r.receiptId);
		const [row] = await rowsOf("buy-d");
		expect(row?.countryCode).toBe("BG");
		expect(row?.purchasedOn).toBe("2026-12-21");
	});

	test("a Receipt that is read but not confirmed makes no Purchase", async () => {
		await makeReceipt(database.db, {
			ownerSub: "buy-e",
			storeId,
			purchasedAt: new Date("2026-12-20T12:00:00Z"),
			lines: [{ name: "MILK", amountMinor: 175, productId: tescoMilk }],
		});
		expect((await rowsOf("buy-e")).length).toBe(0);
	});
});
