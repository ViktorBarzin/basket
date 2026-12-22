/**
 * The Receipt's Chain and Store (research R3): the Chain by name within the
 * currency's Country, the Store by pg_trgm similarity above 0.6, and a
 * Store the Shopper adds.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { chainId, makeReceipt, makeStore } from "#/test/receipts-data.server";
import { receipt, store } from "../db/schema.server";
import {
	countryOfCurrency,
	findChain,
	listChains,
	preselect,
	setReceiptStore,
	storeCandidates,
} from "./store.server";

let database: SeededDatabase;
let tesco: string;
let whitechapel: string;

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
		await setReceiptStore(database.db, "store-a", receiptId, {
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
			setReceiptStore(database.db, "store-b", receiptId, {
				storeId: whitechapel,
			}),
		).rejects.toMatchObject({ status: 404 });
		await setReceiptStore(database.db, "store-a", receiptId, {
			storeId: whitechapel,
		});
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
