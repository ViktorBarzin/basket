/**
 * Editing a Receipt's lines (receipt.shopper-confirms,
 * match.shopper-corrects, data-model.md `receipt_line`).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, asc, eq, isNull } from "drizzle-orm";

import { priceKeys } from "#/lib/query-keys";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainId,
	eventually,
	listenEvents,
	makeProduct,
	makeReceipt,
	makeStore,
	noon,
	typeId,
} from "#/test/receipts-data.server";
import { price, receipt, receiptLine, source } from "../db/schema.server";
import { confirmReceipt } from "./confirm.server";
import {
	addLine,
	deleteLine,
	updateLine,
	updateReceiptDetails,
} from "./lines.server";
import { getReceiptView } from "./view.server";

let database: SeededDatabase;
let tesco: string;
let storeId: string;
let milkType: string;
let breadType: string;
let tescoMilk: string;
let tescoMilkSmall: string;
let receiptsGb: string;
let listener: Awaited<ReturnType<typeof listenEvents>>;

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
	tescoMilkSmall = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-milk-2pt",
		name: "Tesco Semi Skimmed Milk 2 Pints",
		typeId: milkType,
		size: [1136, "ml"],
	});
	const [src] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, "receipts-gb"));
	receiptsGb = src?.id ?? "";
	listener = await listenEvents(database.url);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listener?.close();
	await database?.drop();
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

	test("receipt.discount-lines: a discount added or typed as a positive amount is saved below zero, and so is an item turned into a discount", async () => {
		const r = await receiptWithLines("lines-a");
		const added = await addLine(database.db, "lines-a", r.receiptId, {
			name: "CLUBCARD PRICE SAVING",
			quantity: 1,
			amountMinor: 30,
			kind: "discount",
			adjustsLineId: r.lineIds[0] ?? null,
		});
		await updateLine(database.db, "lines-a", r.lineIds[1] ?? "", {
			kind: "discount",
			adjustsLineId: r.lineIds[0] ?? null,
		});
		const saved = await lines(r.receiptId);
		expect(saved.find((l) => l.id === added)?.amountMinor).toBe(-30);
		expect(saved[1]?.amountMinor).toBe(-120);
		await updateLine(database.db, "lines-a", r.lineIds[1] ?? "", {
			kind: "deposit",
			amountMinor: 20,
		});
		expect((await lines(r.receiptId))[1]?.amountMinor).toBe(20);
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

/** The open receipt Prices at one Store, as [Product, kind, amount]. */
async function openReceiptPrices(atStore: string) {
	const rows = await database.db
		.select()
		.from(price)
		.where(
			and(
				eq(price.sourceId, receiptsGb),
				eq(price.storeId, atStore),
				isNull(price.seenTo),
			),
		);
	return rows.map((p) => [p.productId, p.kind, p.amountMinor]).sort();
}

/**
 * A confirmed Receipt at its own Store: misread milk at 17.50, with a
 * Clubcard saving. One per owner, since one owner's same paper is a duplicate.
 */
async function confirmedMilk(owner: string, storeName: string) {
	const at = await makeStore(database.db, { chainId: tesco, name: storeName });
	const r = await makeReceipt(database.db, {
		ownerSub: owner,
		chainId: tesco,
		storeId: at,
		purchasedAt: noon("2026-12-20"),
		lines: [
			{
				name: "TESCO SEMI SKIM MILK 4PT",
				amountMinor: 1750,
				productId: tescoMilk,
			},
			{
				name: "CLUBCARD SAVING",
				amountMinor: -50,
				kind: "discount",
				adjusts: 0,
			},
		],
	});
	await confirmReceipt(database.db, owner, r.receiptId);
	expect(await openReceiptPrices(at)).toEqual(
		[
			[tescoMilk, "card", 1700],
			[tescoMilk, "shelf", 1750],
		].sort(),
	);
	return { ...r, storeId: at };
}

describe.skipIf(!testAdminUrl)(
	"receipt Prices after a confirmed line changes",
	() => {
		test("match.receipt-price: deleting a matched line of a confirmed Receipt closes its receipt Prices and tells every tab", async () => {
			const r = await confirmedMilk("prices-a", "Tesco Delete");
			const before = listener.events.length;
			await deleteLine(database.db, "prices-a", r.lineIds[0] ?? "");
			expect(await openReceiptPrices(r.storeId)).toEqual([]);
			const told = () =>
				listener.events
					.slice(before)
					.some(
						(e) =>
							e.to === null &&
							JSON.stringify(e.event.keys).includes(
								JSON.stringify(priceKeys.all),
							),
					);
			expect(await eventually(told)).toBe(true);
		});

		test("match.receipt-price: clearing a confirmed line's Product closes its receipt Prices", async () => {
			const r = await confirmedMilk("prices-b", "Tesco Clear");
			await updateLine(database.db, "prices-b", r.lineIds[0] ?? "", {
				productTypeId: milkType,
			});
			expect(await openReceiptPrices(r.storeId)).toEqual([]);
			const [line] = await lines(r.receiptId);
			expect(line?.priceId).toBeNull();
		});

		test("match.receipt-price: changing a confirmed line's Product closes the old Product's receipt Prices and opens the new one's", async () => {
			const r = await confirmedMilk("prices-c", "Tesco Change");
			await updateLine(database.db, "prices-c", r.lineIds[0] ?? "", {
				productId: tescoMilkSmall,
				amountMinor: 175,
			});
			expect(await openReceiptPrices(r.storeId)).toEqual(
				[
					[tescoMilkSmall, "card", 125],
					[tescoMilkSmall, "shelf", 175],
				].sort(),
			);
		});

		test("match.receipt-price: deleting the Clubcard saving of a confirmed line closes its Card price and keeps the Shelf price", async () => {
			const r = await confirmedMilk("prices-d", "Tesco Saving");
			await deleteLine(database.db, "prices-d", r.lineIds[1] ?? "");
			expect(await openReceiptPrices(r.storeId)).toEqual([
				[tescoMilk, "shelf", 1750],
			]);
			const [line] = await lines(r.receiptId);
			const [linked] = await database.db
				.select()
				.from(price)
				.where(eq(price.id, line?.priceId ?? -1));
			expect(linked?.kind).toBe("shelf");
			expect(linked?.seenTo).toBeNull();
		});

		test("receipt.discount-lines: a discount stored or typed as a positive amount still makes a Card price below the Shelf price", async () => {
			const at = await makeStore(database.db, {
				chainId: tesco,
				name: "Tesco Positive",
			});
			const r = await makeReceipt(database.db, {
				ownerSub: "prices-f",
				chainId: tesco,
				storeId: at,
				purchasedAt: noon("2026-12-20"),
				lines: [
					{
						name: "TESCO SEMI SKIM MILK 4PT",
						amountMinor: 175,
						productId: tescoMilk,
					},
					{
						name: "CLUBCARD PRICE SAVING",
						amountMinor: 30,
						kind: "discount",
						adjusts: 0,
					},
				],
			});
			await confirmReceipt(database.db, "prices-f", r.receiptId);
			expect(await openReceiptPrices(at)).toEqual(
				[
					[tescoMilk, "card", 145],
					[tescoMilk, "shelf", 175],
				].sort(),
			);
			await updateLine(database.db, "prices-f", r.lineIds[1] ?? "", {
				amountMinor: 40,
			});
			expect((await lines(r.receiptId))[1]?.amountMinor).toBe(-40);
			expect(await openReceiptPrices(at)).toEqual(
				[
					[tescoMilk, "card", 135],
					[tescoMilk, "shelf", 175],
				].sort(),
			);
		});

		test("match.receipt-price: changing an item line to a deposit closes its receipt Prices", async () => {
			const r = await confirmedMilk("prices-e", "Tesco Kind");
			await deleteLine(database.db, "prices-e", r.lineIds[1] ?? "");
			await updateLine(database.db, "prices-e", r.lineIds[0] ?? "", {
				kind: "deposit",
				adjustsLineId: null,
			});
			expect(await openReceiptPrices(r.storeId)).toEqual([]);
		});
	},
);

describe.skipIf(!testAdminUrl)("the purchase time the Shopper types", () => {
	async function storedAt(receiptId: string) {
		const [row] = await database.db
			.select({ purchasedAt: receipt.purchasedAt })
			.from(receipt)
			.where(eq(receipt.id, receiptId));
		return row?.purchasedAt?.toISOString() ?? null;
	}

	test("receipt.shopper-confirms: a time typed on a Sofia Receipt is Sofia time, whatever zone the browser is in", async () => {
		const lidl = await chainId(database.db, "BG", "lidl");
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "dates-a",
			chainId: lidl,
			currency: "EUR",
		});
		await updateReceiptDetails(database.db, "dates-a", receiptId, {
			purchasedLocal: "2026-12-20T23:30",
		});
		expect(await storedAt(receiptId)).toBe("2026-12-20T21:30:00.000Z");
		const view = await getReceiptView(database.db, "dates-a", receiptId);
		expect(view.purchasedLocal).toBe("2026-12-20T23:30");
	});

	test("receipt.shopper-confirms: a time typed on a London Receipt is London time, summer time included", async () => {
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "dates-a",
			chainId: tesco,
		});
		await updateReceiptDetails(database.db, "dates-a", receiptId, {
			purchasedLocal: "2026-07-01T09:05",
		});
		expect(await storedAt(receiptId)).toBe("2026-07-01T08:05:00.000Z");
		const view = await getReceiptView(database.db, "dates-a", receiptId);
		expect(view.purchasedLocal).toBe("2026-07-01T09:05");
	});

	test("a typed time that is not a date and time is refused", async () => {
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "dates-a",
			chainId: tesco,
		});
		await expect(
			updateReceiptDetails(database.db, "dates-a", receiptId, {
				purchasedLocal: "2026-13-40T25:00",
			}),
		).rejects.toMatchObject({ status: 400 });
	});

	test("receipt.shopper-confirms: a date later than today in the Receipt's Country is refused, typed or as an instant", async () => {
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "dates-a",
			chainId: tesco,
		});
		await expect(
			updateReceiptDetails(database.db, "dates-a", receiptId, {
				purchasedLocal: "2099-12-20T12:00",
			}),
		).rejects.toMatchObject({ status: 400, code: "future_date" });
		await expect(
			updateReceiptDetails(database.db, "dates-a", receiptId, {
				purchasedAt: new Date("2099-12-20T12:00:00Z"),
			}),
		).rejects.toMatchObject({ status: 400, code: "future_date" });
		expect(await storedAt(receiptId)).toBeNull();
	});
});
