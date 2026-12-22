/**
 * The Receipt's Chain and Store (research R3): the Chain by name within the
 * currency's Country, the Store by pg_trgm similarity above 0.6, and a
 * Store the Shopper adds.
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
import { receipt, receiptLine, store } from "../db/schema.server";
import { RECEIPT_MATCH } from "./common.server";
import {
	afterToday,
	countryOfCurrency,
	findChain,
	listChains,
	preselect,
	realLocalTime,
	setReceiptStore,
	storeCandidates,
} from "./store.server";

let database: SeededDatabase;
let tesco: string;
let whitechapel: string;
const sent: { name: string; data: object }[] = [];
const queue = {
	send: async (name: string, data: object) => {
		sent.push({ name, data });
		return "job";
	},
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_store_test");
	tesco = await chainId(database.db, "GB", "tesco");
	whitechapel = await makeStore(database.db, {
		chainId: tesco,
		name: "Tesco Express Whitechapel",
		address: "1 Whitechapel Road, London E1 1AA",
	});
	await makeStore(database.db, {
		chainId: tesco,
		name: "Tesco Superstore Surrey Quays",
		address: "Redriff Road, London SE16 7LL",
	});
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

describe.skipIf(!testAdminUrl)("Receipt Store", () => {
	test("the Chain is found by name within the Country the currency gives", async () => {
		const gb = await countryOfCurrency(database.db, "GBP");
		expect(gb?.code).toBe("GB");
		const bg = await countryOfCurrency(database.db, "eur");
		expect(bg?.code).toBe("BG");
		expect((await findChain(database.db, "TESCO", "GB"))?.id).toBe(tesco);
		expect((await findChain(database.db, "Tesco Express", "GB"))?.id).toBe(
			tesco,
		);
		// Lidl is a Chain in both Countries: the currency decides.
		const lidlBg = await chainId(database.db, "BG", "lidl");
		expect((await findChain(database.db, "Lidl", "BG"))?.id).toBe(lidlBg);
		expect(await findChain(database.db, "Lidl", null)).toBeNull();
		expect(await findChain(database.db, "Corner Shop", "GB")).toBeNull();
	});

	test("a Store with similarity above 0.6 on name and address is preselected", async () => {
		const candidates = await storeCandidates(database.db, tesco, {
			name: "Tesco Express Whitechapel",
			address: "1 Whitechapel Road, London E1 1AA",
		});
		expect(candidates[0]?.id).toBe(whitechapel);
		expect(candidates[0]?.similarity).toBeGreaterThan(0.6);
		expect(preselect(candidates)).toBe(whitechapel);
	});

	test("below 0.6, no Store is set and candidates are listed", async () => {
		const candidates = await storeCandidates(database.db, tesco, {
			name: "Tesco Metro",
			address: "Oxford Street",
		});
		expect(candidates.length).toBe(2);
		expect(preselect(candidates)).toBeNull();
	});

	test("setReceiptStore with newStore inserts a Store with added_by_sub set to the Shopper", async () => {
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "store-a",
		});
		await setReceiptStore(database.db, queue, "store-a", receiptId, {
			newStore: {
				chainId: tesco,
				name: "Tesco Express Bow",
				address: "2 Bow Road",
			},
		});
		const [row] = await database.db
			.select({ receipt, store })
			.from(receipt)
			.innerJoin(store, eq(store.id, receipt.storeId))
			.where(eq(receipt.id, receiptId));
		expect(row?.store.addedBySub).toBe("store-a");
		expect(row?.store.city).toBe("London");
		expect(row?.receipt.chainId).toBe(tesco);
	});

	test("shopper.own-data: Shopper b cannot set the Store of Shopper a's Receipt", async () => {
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "store-a",
		});
		await expect(
			setReceiptStore(database.db, queue, "store-b", receiptId, {
				storeId: whitechapel,
			}),
		).rejects.toMatchObject({ status: 404 });
		await setReceiptStore(database.db, queue, "store-a", receiptId, {
			storeId: whitechapel,
		});
	});

	test("match.line-to-product: a Store of another Chain clears the old Chain's Products, keeps each line's Product type, and queues receipt.match again", async () => {
		const milkType = await typeId(database.db, "semi-skimmed-milk-2-pints");
		const breadType = await typeId(database.db, "white-bread-800g");
		const tescoMilk = await makeProduct(database.db, {
			chainId: tesco,
			code: "tesco-milk-chain",
			name: "Tesco Semi Skimmed Milk 4 Pints",
			typeId: milkType,
		});
		const tescoBread = await makeProduct(database.db, {
			chainId: tesco,
			code: "tesco-bread-chain",
			name: "Tesco White Bread 800g",
			typeId: breadType,
		});
		const sainsburys = await chainId(database.db, "GB", "sainsburys");
		const holborn = await makeStore(database.db, {
			chainId: sainsburys,
			name: "Sainsbury's Holborn",
		});
		const { receiptId, lineIds } = await makeReceipt(database.db, {
			ownerSub: "store-a",
			chainId: tesco,
			purchasedAt: noon("2026-12-20"),
			lines: [
				{ name: "SEMI SKIM MILK", amountMinor: 175, productId: tescoMilk },
				{ name: "WHITE LOAF", amountMinor: 120, productId: tescoBread },
			],
		});
		// The Shopper picked the loaf's Product by hand.
		await database.db
			.update(receiptLine)
			.set({ matchSource: "shopper" })
			.where(eq(receiptLine.id, lineIds[1] ?? ""));
		sent.length = 0;
		await setReceiptStore(database.db, queue, "store-a", receiptId, {
			storeId: holborn,
		});
		const rows = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.receiptId, receiptId))
			.orderBy(asc(receiptLine.position));
		expect(
			rows.map((l) => [l.productId, l.productTypeId, l.matchSource]),
		).toEqual([
			[null, milkType, "none"],
			[null, breadType, "shopper"],
		]);
		expect(sent).toEqual([{ name: RECEIPT_MATCH, data: { receiptId } }]);
	});

	test("match.line-to-product: a Store of the same Chain keeps the matched Products and queues nothing", async () => {
		const milkType = await typeId(database.db, "semi-skimmed-milk-2-pints");
		const tescoMilk = await makeProduct(database.db, {
			chainId: tesco,
			code: "tesco-milk-same",
			name: "Tesco Semi Skimmed Milk 2 Pints",
			typeId: milkType,
		});
		const { receiptId } = await makeReceipt(database.db, {
			ownerSub: "store-a",
			chainId: tesco,
			lines: [
				{ name: "SEMI SKIM MILK", amountMinor: 95, productId: tescoMilk },
			],
		});
		sent.length = 0;
		await setReceiptStore(database.db, queue, "store-a", receiptId, {
			storeId: whitechapel,
		});
		const [line] = await database.db
			.select()
			.from(receiptLine)
			.where(eq(receiptLine.receiptId, receiptId));
		expect(line?.productId).toBe(tescoMilk);
		expect(sent).toEqual([]);
	});
});

describe.skipIf(!testAdminUrl)("listChains", () => {
	test("lists every Chain with its Country, for the add Store form", async () => {
		const chains = await listChains(database.db);
		expect(chains).toContainEqual({
			id: tesco,
			name: "Tesco",
			countryCode: "GB",
		});
		expect(chains.some((c) => c.countryCode === "BG")).toBe(true);
	});
});

describe("Receipt dates", () => {
	test("receipt.reads-lines: a printed time is kept only when it is a real date and time", () => {
		expect(realLocalTime("2026-12-20T18:42")).toBe("2026-12-20T18:42");
		expect(realLocalTime(" 2026-12-20 18:42:05 ")).toBe("2026-12-20T18:42:05");
		expect(realLocalTime("2026-12-20")).toBe("2026-12-20");
		expect(realLocalTime("2028-02-29T00:00")).toBe("2028-02-29T00:00");
		for (const bad of [
			"2026-02-30T12:00",
			"2026-12-20T25:61",
			"2026-12-20T23:60",
			"2026-13-40",
			"20/12/26",
			"",
		])
			expect(realLocalTime(bad)).toBeNull();
	});

	test("receipt.shopper-confirms: a day after today in the Country is in the future, today is not", () => {
		// 23:30 in London on 31 December is already 1 January in Sofia.
		const now = new Date("2026-12-31T23:30:00Z");
		expect(afterToday("2026-12-31", "Europe/London", now)).toBe(false);
		expect(afterToday("2027-01-01", "Europe/London", now)).toBe(true);
		expect(afterToday("2027-01-01", "Europe/Sofia", now)).toBe(false);
	});
});
