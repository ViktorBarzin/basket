/**
 * Confirming a Receipt (research R4, R5, R7, R9) on the test database:
 * the checks, the fingerprint and duplicates, receipt Prices, Purchases,
 * and closing the Trip (receipt.no-duplicates, match.receipt-price,
 * match.line-to-type, receipt.shopper-confirms).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";

import { dueKeys, priceKeys, receiptKeys } from "#/lib/query-keys";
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
import {
	price,
	purchase,
	receipt,
	receiptLine,
	source,
	trip,
} from "../db/schema.server";
import { getTypeComparison } from "../prices/query.server";
import { confirmReceipt, fingerprintOf } from "./confirm.server";
import { updateLine } from "./lines.server";

const DAY = "2026-12-20";
let database: SeededDatabase;
let listener: Awaited<ReturnType<typeof listenEvents>>;
let tesco: string;
let storeId: string;
let milkType: string;
let breadType: string;
let tescoMilk: string;
let receiptsGb: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_confirm_test");
	const db = database.db;
	listener = await listenEvents(database.url);
	tesco = await chainId(db, "GB", "tesco");
	storeId = await makeStore(db, { chainId: tesco, name: "Tesco Express" });
	milkType = await typeId(db, "semi-skimmed-milk-2-pints");
	breadType = await typeId(db, "white-bread-800g");
	tescoMilk = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-milk",
		name: "Tesco British Semi Skimmed Milk 2.272L, 4 Pints",
		typeId: milkType,
		size: [2272, "ml"],
	});
	const [src] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, "receipts-gb"));
	receiptsGb = src?.id ?? "";
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listener?.close();
	await database?.drop();
});

async function receiptRow(id: string) {
	const [row] = await database.db
		.select()
		.from(receipt)
		.where(eq(receipt.id, id));
	if (!row) throw new Error("no receipt");
	return row;
}

async function purchasesOf(owner: string) {
	return database.db
		.select()
		.from(purchase)
		.where(eq(purchase.ownerSub, owner));
}

function tescoLines(milkAmount = 175) {
	return [
		{
			name: "TESCO SEMI SKIM MILK 4PT",
			amountMinor: milkAmount,
			productId: tescoMilk,
		},
		{ name: "BAKERY SOURDOUGH", amountMinor: 120, productTypeId: breadType },
	];
}

describe.skipIf(!testAdminUrl)("confirmReceipt", () => {
	test("confirm is refused without a Store, a date, or a Product type for every item line", async () => {
		const noStore = await makeReceipt(database.db, {
			ownerSub: "confirm-a",
			purchasedAt: noon(DAY),
			lines: tescoLines(),
		});
		await expect(
			confirmReceipt(database.db, "confirm-a", noStore.receiptId),
		).rejects.toMatchObject({ status: 400, code: "store_required" });
		const noDate = await makeReceipt(database.db, {
			ownerSub: "confirm-a",
			storeId,
			lines: tescoLines(),
		});
		await expect(
			confirmReceipt(database.db, "confirm-a", noDate.receiptId),
		).rejects.toMatchObject({ code: "date_required" });
		const untyped = await makeReceipt(database.db, {
			ownerSub: "confirm-a",
			storeId,
			purchasedAt: noon(DAY),
			lines: [{ name: "MYSTERY", amountMinor: 99 }],
		});
		await expect(
			confirmReceipt(database.db, "confirm-a", untyped.receiptId),
		).rejects.toMatchObject({ code: "type_required" });
		expect((await receiptRow(untyped.receiptId)).status).toBe("read");
	});

	test("confirm sets the Country from the Store and the fingerprint of research R4", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-b",
			storeId,
			chainId: tesco,
			purchasedAt: noon(DAY),
			totalMinor: 295,
			receiptNumber: "1",
			lines: tescoLines(),
		});
		expect(await confirmReceipt(database.db, "confirm-b", r.receiptId)).toEqual(
			{ status: "confirmed" },
		);
		const row = await receiptRow(r.receiptId);
		expect(row.status).toBe("confirmed");
		expect(row.countryCode).toBe("GB");
		expect(row.confirmedAt).not.toBeNull();
		expect(row.fingerprint).toBe(
			fingerprintOf({
				chainId: tesco,
				purchasedAt: noon(DAY),
				totalMinor: 295,
				receiptNumber: "1",
			}),
		);
	});

	test("receipt.no-duplicates: a second Receipt with the same fingerprint ends duplicate with duplicate_of set, and the Purchase count does not change", async () => {
		const at = new Date(`${DAY}T09:15:30Z`);
		const first = await makeReceipt(database.db, {
			ownerSub: "confirm-c",
			storeId,
			purchasedAt: at,
			totalMinor: 295,
			lines: tescoLines(),
		});
		await confirmReceipt(database.db, "confirm-c", first.receiptId);
		const count = (await purchasesOf("confirm-c")).length;
		expect(count).toBe(2);
		// A second photo of the same paper: read again, a few seconds apart.
		const second = await makeReceipt(database.db, {
			ownerSub: "confirm-c",
			storeId,
			purchasedAt: new Date(`${DAY}T09:15:10Z`),
			totalMinor: 295,
			lines: tescoLines(),
		});
		expect(
			await confirmReceipt(database.db, "confirm-c", second.receiptId),
		).toEqual({ status: "duplicate", duplicateOf: first.receiptId });
		const row = await receiptRow(second.receiptId);
		expect(row.status).toBe("duplicate");
		expect(row.duplicateOf).toBe(first.receiptId);
		expect((await purchasesOf("confirm-c")).length).toBe(count);
		// Another Shopper's same Receipt is no duplicate of it.
		const other = await makeReceipt(database.db, {
			ownerSub: "confirm-d",
			storeId,
			purchasedAt: at,
			totalMinor: 295,
			lines: tescoLines(),
		});
		expect(
			(await confirmReceipt(database.db, "confirm-d", other.receiptId)).status,
		).toBe("confirmed");
	});

	test("match.receipt-price: a matched line opens an In-store price in source receipts-gb at that Store on that date, sets price.receipt_line_id and the line's price_id", async () => {
		const elsewhere = await makeStore(database.db, {
			chainId: tesco,
			name: "Tesco Mile End",
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-e",
			storeId: elsewhere,
			purchasedAt: noon("2026-12-19"),
			totalMinor: 299,
			lines: tescoLines(179),
		});
		await confirmReceipt(database.db, "confirm-e", r.receiptId);
		const [line] = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.id, r.lineIds[0] ?? ""));
		const [row] = await database.db
			.select()
			.from(price)
			.where(eq(price.id, line?.priceId ?? -1));
		expect(row?.sourceId).toBe(receiptsGb);
		expect(row?.storeId).toBe(elsewhere);
		expect(row?.productId).toBe(tescoMilk);
		expect(row?.kind).toBe("shelf");
		expect(row?.amountMinor).toBe(179);
		expect(row?.seenFrom).toBe("2026-12-19");
		expect(row?.receiptLineId).toBe(r.lineIds[0] ?? "");
		// An older Receipt at the same Store changes nothing the Source holds.
		const older = await makeReceipt(database.db, {
			ownerSub: "confirm-e",
			storeId: elsewhere,
			purchasedAt: noon("2026-12-12"),
			lines: tescoLines(169),
		});
		await confirmReceipt(database.db, "confirm-e", older.receiptId);
		const open = await database.db
			.select()
			.from(price)
			.where(
				and(
					eq(price.storeId, elsewhere),
					eq(price.productId, tescoMilk),
					isNull(price.seenTo),
				),
			);
		expect(open.map((p) => p.amountMinor)).toEqual([179]);
	});

	test("price.receipt-is-in-store: a receipt Price from the last 14 days is a fresh In-store price at that Store", async () => {
		const comparison = await getTypeComparison(database.db, {
			typeId: milkType,
			country: "GB",
			storeId,
			date: "2026-12-22",
		});
		const row = comparison?.rows.find((r) => r.product.id === tescoMilk);
		expect(row?.inStore).toBe(true);
		expect(row?.stale).toBe(false);
		expect(row?.source.slug).toBe("receipts-gb");
		const later = await getTypeComparison(database.db, {
			typeId: milkType,
			country: "GB",
			storeId,
			date: "2027-01-10",
		});
		expect(later?.rows.some((r) => r.product.id === tescoMilk)).toBe(false);
	});

	test("a Clubcard Price discount makes the matched Price a Card price at the effective amount and the printed amount a Shelf price", async () => {
		const store2 = await makeStore(database.db, {
			chainId: tesco,
			name: "Tesco Metro",
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-f",
			storeId: store2,
			purchasedAt: noon(DAY),
			lines: [
				{
					name: "TESCO SEMI SKIM MILK 4PT",
					amountMinor: 175,
					productId: tescoMilk,
				},
				{
					name: "CLUBCARD PRICE SAVING",
					amountMinor: -30,
					kind: "discount",
					adjusts: 0,
				},
			],
		});
		await confirmReceipt(database.db, "confirm-f", r.receiptId);
		const rows = await database.db
			.select()
			.from(price)
			.where(
				and(
					eq(price.storeId, store2),
					eq(price.sourceId, receiptsGb),
					isNull(price.seenTo),
				),
			);
		expect(rows.map((p) => [p.kind, p.amountMinor]).sort()).toEqual([
			["card", 145],
			["shelf", 175],
		]);
		const [line] = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.id, r.lineIds[0] ?? ""));
		expect(rows.find((p) => p.id === line?.priceId)?.kind).toBe("card");
		// The discount is no Purchase; the milk's Purchase is at the effective amount.
		const bought = await purchasesOf("confirm-f");
		expect(bought.length).toBe(1);
		expect(bought[0]?.effectiveAmountMinor).toBe(145);
	});

	test("match.line-to-type: a confirmed line with no Product becomes a Purchase of its Product type and writes no Price", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-g",
			storeId,
			purchasedAt: noon(DAY),
			lines: [
				{
					name: "BAKERY SOURDOUGH",
					amountMinor: 120,
					productTypeId: breadType,
				},
			],
		});
		await confirmReceipt(database.db, "confirm-g", r.receiptId);
		const bought = await purchasesOf("confirm-g");
		expect(bought.map((p) => p.productTypeId)).toEqual([breadType]);
		const [line] = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.id, r.lineIds[0] ?? ""));
		expect(line?.priceId).toBeNull();
	});

	test("an unreadable Receipt can be confirmed with the lines that were read", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-h",
			storeId,
			purchasedAt: noon("2026-12-10"),
			status: "unreadable",
			lines: [
				{
					name: "BAKERY SOURDOUGH",
					amountMinor: 120,
					productTypeId: breadType,
				},
			],
		});
		expect(
			(await confirmReceipt(database.db, "confirm-h", r.receiptId)).status,
		).toBe("confirmed");
	});

	test("receipt.shopper-confirms: editing a confirmed line keeps the Receipt confirmed and updates its receipt Price", async () => {
		const store3 = await makeStore(database.db, {
			chainId: tesco,
			name: "Tesco Extra",
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-i",
			storeId: store3,
			purchasedAt: noon(DAY),
			lines: tescoLines(175),
		});
		await confirmReceipt(database.db, "confirm-i", r.receiptId);
		await updateLine(database.db, "confirm-i", r.lineIds[0] ?? "", {
			amountMinor: 165,
		});
		expect((await receiptRow(r.receiptId)).status).toBe("confirmed");
		const [line] = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.id, r.lineIds[0] ?? ""));
		const [row] = await database.db
			.select()
			.from(price)
			.where(eq(price.id, line?.priceId ?? -1));
		expect(row?.amountMinor).toBe(165);
		expect(line?.edited).toBe(true);
	});

	test("a confirmed Receipt dated on or after the Trip date closes the open Trip of its Country", async () => {
		const [early] = await database.db
			.insert(trip)
			.values({ ownerSub: "confirm-j", countryCode: "GB", tripDate: DAY })
			.returning();
		const before = await makeReceipt(database.db, {
			ownerSub: "confirm-j",
			storeId,
			purchasedAt: noon("2026-12-19"),
			lines: [
				{
					name: "BAKERY SOURDOUGH",
					amountMinor: 120,
					productTypeId: breadType,
				},
			],
		});
		await confirmReceipt(database.db, "confirm-j", before.receiptId);
		const [still] = await database.db
			.select()
			.from(trip)
			.where(eq(trip.id, early?.id ?? ""));
		expect(still?.status).toBe("open");
		const on = await makeReceipt(database.db, {
			ownerSub: "confirm-j",
			storeId,
			purchasedAt: noon(DAY),
			lines: [
				{
					name: "BAKERY SOURDOUGH",
					amountMinor: 121,
					productTypeId: breadType,
				},
			],
		});
		await confirmReceipt(database.db, "confirm-j", on.receiptId);
		const [closed] = await database.db
			.select()
			.from(trip)
			.where(eq(trip.id, early?.id ?? ""));
		expect(closed?.status).toBe("done");
		expect(closed?.doneAt).not.toBeNull();
	});

	test("receipt.shopper-confirms: confirm refuses a Receipt dated later than today, and leaves the shared Price and the Trip alone", async () => {
		const milk = await makeReceipt(database.db, {
			ownerSub: "confirm-f1",
			storeId,
			purchasedAt: noon(DAY),
			lines: [
				{
					name: "TESCO SEMI SKIM MILK 4PT",
					amountMinor: 177,
					productId: tescoMilk,
				},
			],
		});
		await confirmReceipt(database.db, "confirm-f1", milk.receiptId);
		const openPrices = () =>
			database.db
				.select()
				.from(price)
				.where(
					and(
						eq(price.productId, tescoMilk),
						eq(price.storeId, storeId),
						eq(price.sourceId, receiptsGb),
						isNull(price.seenTo),
					),
				);
		const before = await openPrices();
		expect(before.length).toBeGreaterThan(0);
		const [open] = await database.db
			.insert(trip)
			.values({ ownerSub: "confirm-f2", countryCode: "GB", tripDate: DAY })
			.returning();
		const future = await makeReceipt(database.db, {
			ownerSub: "confirm-f2",
			storeId,
			purchasedAt: noon("2099-12-20"),
			lines: [
				{
					name: "TESCO SEMI SKIM MILK 4PT",
					amountMinor: 199,
					productId: tescoMilk,
				},
			],
		});
		await expect(
			confirmReceipt(database.db, "confirm-f2", future.receiptId),
		).rejects.toMatchObject({ status: 400, code: "future_date" });
		expect((await receiptRow(future.receiptId)).status).toBe("read");
		expect(await openPrices()).toEqual(before);
		const [still] = await database.db
			.select()
			.from(trip)
			.where(eq(trip.id, open?.id ?? ""));
		expect(still?.status).toBe("open");
		expect(await purchasesOf("confirm-f2")).toEqual([]);
	});

	test("receipt Prices publish priceKeys to everyone, and the Receipt publishes receiptKeys and dueKeys to the owner's sub", async () => {
		const store4 = await makeStore(database.db, {
			chainId: tesco,
			name: "Tesco Bow",
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-owner",
			storeId: store4,
			purchasedAt: noon(DAY),
			lines: tescoLines(),
		});
		await confirmReceipt(database.db, "confirm-owner", r.receiptId);
		const has = (to: string | null, key: readonly string[]) =>
			listener.events.some(
				(e) =>
					e.to === to &&
					JSON.stringify(e.event.keys).includes(JSON.stringify(key)),
			);
		expect(await eventually(() => has(null, priceKeys.all))).toBe(true);
		expect(await eventually(() => has("confirm-owner", receiptKeys.all))).toBe(
			true,
		);
		expect(has("confirm-owner", dueKeys.all)).toBe(true);
		expect(has(null, receiptKeys.all)).toBe(false);
	});

	test("match.line-to-product: confirm refuses a line whose Product is of another Chain than the Receipt's Store", async () => {
		const sainsburys = await chainId(database.db, "GB", "sainsburys");
		const holborn = await makeStore(database.db, {
			chainId: sainsburys,
			name: "Sainsbury's Holborn",
		});
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-chain",
			storeId: holborn,
			chainId: sainsburys,
			purchasedAt: noon(DAY),
			lines: tescoLines(),
		});
		await expect(
			confirmReceipt(database.db, "confirm-chain", r.receiptId),
		).rejects.toMatchObject({ status: 400, code: "product_of_other_chain" });
		expect((await receiptRow(r.receiptId)).status).toBe("read");
		const written = await database.db
			.select()
			.from(price)
			.where(eq(price.storeId, holborn));
		expect(written).toEqual([]);
	});

	test("shopper.own-data: Shopper b cannot confirm Shopper a's Receipt", async () => {
		const r = await makeReceipt(database.db, {
			ownerSub: "confirm-a",
			storeId,
			purchasedAt: noon(DAY),
			lines: tescoLines(),
		});
		await expect(
			confirmReceipt(database.db, "confirm-b", r.receiptId),
		).rejects.toMatchObject({ status: 404 });
	});
});
