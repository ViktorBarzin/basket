/**
 * Editing a Receipt's lines (receipt.shopper-confirms,
 * match.shopper-corrects, data-model.md `receipt_line`).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asc, eq } from "drizzle-orm";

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
	noon,
	typeId,
} from "#/test/receipts-data.server";
import { receiptLine } from "../db/schema.server";
import { confirmReceipt } from "./confirm.server";
import { addLine, deleteLine, updateLine } from "./lines.server";
import { getReceiptView } from "./view.server";

let database: SeededDatabase;
let tesco: string;
let storeId: string;
let milkType: string;
let breadType: string;
let tescoMilk: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_lines_test");
	const db = database.db;
	tesco = await chainId(db, "GB", "tesco");
	storeId = await makeStore(db, { chainId: tesco, name: "Tesco Express" });
	milkType = await typeId(db, "semi-skimmed-milk-2-pints");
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

async function receiptWithLines(owner: string) {
	return makeReceipt(database.db, {
		ownerSub: owner,
		chainId: tesco,
		storeId,
		purchasedAt: noon("2026-12-20"),
		totalMinor: 295,
		lines: [
			{
				name: "TESCO SEMI SKIM MILK 4PT",
				amountMinor: 175,
				productId: tescoMilk,
			},
			{ name: "BAKERY LOAF", amountMinor: 120, productTypeId: breadType },
		],
	});
}

async function lines(receiptId: string) {
	return database.db
		.select()
		.from(receiptLine)
		.where(eq(receiptLine.receiptId, receiptId))
		.orderBy(asc(receiptLine.position));
}

describe.skipIf(!testAdminUrl)("Receipt lines", () => {
	test("receipt.shopper-confirms: an edited line is saved with edited true and read back after reload", async () => {
		const r = await receiptWithLines("lines-a");
		await updateLine(database.db, "lines-a", r.lineIds[1] ?? "", {
			name: "BAKERY WHITE LOAF",
			amountMinor: 125,
		});
		const view = await getReceiptView(database.db, "lines-a", r.receiptId);
		const loaf = view.lines[1];
		expect(loaf?.name).toBe("BAKERY WHITE LOAF");
		expect(loaf?.amountMinor).toBe(125);
		expect(loaf?.edited).toBe(true);
		// receipt.total-check: the edit leaves the lines 5 over the total.
		expect(view.totalDifferenceMinor).toBe(-5);
	});

	test("receipt.shopper-confirms: adding and deleting a line work before and after confirm", async () => {
		const r = await receiptWithLines("lines-a");
		const added = await addLine(database.db, "lines-a", r.receiptId, {
			name: "CARRIER BAG",
			quantity: 1,
			amountMinor: 10,
			productTypeId: breadType,
		});
		expect((await lines(r.receiptId)).map((l) => l.name)).toContain(
			"CARRIER BAG",
		);
		await deleteLine(database.db, "lines-a", added);
		expect((await lines(r.receiptId)).length).toBe(2);
		await confirmReceipt(database.db, "lines-a", r.receiptId);
		const late = await addLine(database.db, "lines-a", r.receiptId, {
			name: "CLUBCARD SAVING",
			quantity: 1,
			amountMinor: -20,
			kind: "discount",
			adjustsLineId: r.lineIds[0] ?? null,
		});
		const after = await lines(r.receiptId);
		expect(after.find((l) => l.id === late)?.adjustsLineId).toBe(
			r.lineIds[0] ?? "",
		);
		await deleteLine(database.db, "lines-a", late);
		expect((await lines(r.receiptId)).length).toBe(2);
	});

	test("a quantity of 0 is refused", async () => {
		const r = await receiptWithLines("lines-a");
		await expect(
			updateLine(database.db, "lines-a", r.lineIds[0] ?? "", { quantity: 0 }),
		).rejects.toMatchObject({ status: 400 });
	});

	test("adjusts_line_id on an item line is refused", async () => {
		const r = await receiptWithLines("lines-a");
		await expect(
			updateLine(database.db, "lines-a", r.lineIds[1] ?? "", {
				adjustsLineId: r.lineIds[0] ?? null,
			}),
		).rejects.toMatchObject({ status: 400 });
		await expect(
			addLine(database.db, "lines-a", r.receiptId, {
				name: "SAVING",
				quantity: 1,
				amountMinor: -10,
				kind: "discount",
				adjustsLineId: crypto.randomUUID(),
			}),
		).rejects.toMatchObject({ status: 400 });
	});

	test("match.shopper-corrects: changing a line's Product or Product type sets match_source shopper, and choosing a Product clears the direct product_type_id", async () => {
		const r = await receiptWithLines("lines-a");
		await updateLine(database.db, "lines-a", r.lineIds[0] ?? "", {
			productTypeId: breadType,
		});
		let [milk] = await lines(r.receiptId);
		expect(milk?.productId).toBeNull();
		expect(milk?.productTypeId).toBe(breadType);
		expect(milk?.matchSource).toBe("shopper");
		await updateLine(database.db, "lines-a", r.lineIds[0] ?? "", {
			productId: tescoMilk,
		});
		[milk] = await lines(r.receiptId);
		expect(milk?.productId).toBe(tescoMilk);
		expect(milk?.productTypeId).toBeNull();
		expect(milk?.matchSource).toBe("shopper");
		const view = await getReceiptView(database.db, "lines-a", r.receiptId);
		expect(view.lines[0]?.productType?.id).toBe(milkType);
	});

	test("shopper.own-data: Shopper b cannot edit, add to or delete from Shopper a's Receipt", async () => {
		const r = await receiptWithLines("lines-a");
		await expect(
			updateLine(database.db, "lines-b", r.lineIds[0] ?? "", { name: "X" }),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			addLine(database.db, "lines-b", r.receiptId, {
				name: "X",
				quantity: 1,
				amountMinor: 1,
			}),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			deleteLine(database.db, "lines-b", r.lineIds[0] ?? ""),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			getReceiptView(database.db, "lines-b", r.receiptId),
		).rejects.toMatchObject({ status: 404 });
		expect((await lines(r.receiptId))[0]?.name).toBe(
			"TESCO SEMI SKIM MILK 4PT",
		);
	});
});
