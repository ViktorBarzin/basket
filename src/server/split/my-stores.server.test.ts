/**
 * My stores, Loyalty cards and Split settings on the test database
 * (stores.*, split.max-stores-setting, split.min-saving-setting; research R5).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { splitKeys, storeKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainId,
	eventually,
	listenEvents,
	makeStore,
} from "#/test/receipts-data.server";
import { seedSplitPrices } from "#/test/split-seed";
import { store, watchedSettlement } from "../db/schema.server";
import type { JobQueue } from "../sources/kzp-file/watch.server";
import {
	addMyStore,
	addUkStore,
	listMyStores,
	listSettlements,
	removeMyStore,
	searchStores,
	setLoyaltyCard,
	setSplitSettings,
} from "./my-stores.server";

let database: SeededDatabase;
let stores: Awaited<ReturnType<typeof seedSplitPrices>>["stores"];
let chains: Awaited<ReturnType<typeof seedSplitPrices>>["chains"];

function fakeQueue(): JobQueue & {
	sent: Array<{ name: string; data: object }>;
} {
	const sent: Array<{ name: string; data: object }> = [];
	return {
		sent,
		send: async (name, data) => {
			sent.push({ name, data });
			return "job";
		},
	};
}

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("split_my_stores_test");
	({ stores, chains } = await seedSplitPrices(database.db));
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

describe.skipIf(!testAdminUrl)("My stores", () => {
	test("stores.pick-per-country: a Shopper adds a London and a Sofia Store and each Country lists its own", async () => {
		const queue = fakeQueue();
		await addMyStore(database.db, "ms-a", stores.A, queue);
		await addMyStore(database.db, "ms-a", stores.sofiaKaufland, queue);
		const gb = await listMyStores(database.db, "ms-a", "GB");
		const bg = await listMyStores(database.db, "ms-a", "BG");
		expect(gb.stores.map((s) => s.id)).toEqual([stores.A]);
		expect(gb.currency).toBe("GBP");
		expect(bg.stores.map((s) => s.id)).toEqual([stores.sofiaKaufland]);
		expect(bg.currency).toBe("EUR");
		// Sofia is watched already, so nothing is queued.
		expect(queue.sent).toEqual([]);
	});

	test("stores.pick-per-country: a 21st Store in one Country is refused", async () => {
		const queue = fakeQueue();
		for (let i = 0; i < 20; i += 1) {
			const id = await makeStore(database.db, {
				chainId: chains.A,
				name: `Tesco Many ${i}`,
			});
			await addMyStore(database.db, "ms-many", id, queue);
		}
		const extra = await makeStore(database.db, {
			chainId: chains.B,
			name: "Aldi One Too Many",
		});
		await expect(
			addMyStore(database.db, "ms-many", extra, queue),
		).rejects.toMatchObject({ status: 409, code: "too_many_stores" });
		// The limit is per Country: a Sofia Store still goes in.
		await addMyStore(database.db, "ms-many", stores.sofiaLidl, queue);
		expect(
			(await listMyStores(database.db, "ms-many", "BG")).stores,
		).toHaveLength(1);
	});

	test("stores.pick-per-country: adding a Sofia Store in a new settlement watches the settlement and queues kzp.backfill", async () => {
		const varna = await makeStore(database.db, {
			chainId: await chainId(database.db, "BG", "billa"),
			name: "Billa Varna Center",
			city: "Варна",
		});
		await database.db
			.update(store)
			.set({ settlementCode: "10135" })
			.where(eq(store.id, varna));
		const queue = fakeQueue();
		await addMyStore(database.db, "ms-varna", varna, queue);
		expect(queue.sent).toEqual([
			{ name: "kzp.backfill", data: { settlementCode: "10135" } },
		]);
		const watched = await database.db
			.select()
			.from(watchedSettlement)
			.where(eq(watchedSettlement.settlementCode, "10135"));
		expect(watched).toHaveLength(1);
	});

	test("stores.pick-per-country: a UK Store added by name and address records added_by_sub and joins My stores", async () => {
		const added = await addUkStore(database.db, "ms-uk", {
			chainId: chains.C,
			name: "Sainsbury's Local Old Street",
			address: "1 Old Street, EC1V",
		});
		expect(added.chain.name).toBe("Sainsbury's");
		const [row] = await database.db
			.select()
			.from(store)
			.where(eq(store.id, added.id));
		expect(row?.addedBySub).toBe("ms-uk");
		expect(row?.city).toBe("London");
		const mine = await listMyStores(database.db, "ms-uk", "GB");
		expect(mine.stores.map((s) => s.id)).toEqual([added.id]);
		await expect(
			addUkStore(database.db, "ms-uk", {
				chainId: await chainId(database.db, "BG", "kaufland"),
				name: "Kaufland",
				address: "Sofia",
			}),
		).rejects.toMatchObject({ status: 404 });
	});

	test("stores.pick-per-country: adding a UK Store with the same Chain, name and address reuses the shared Store", async () => {
		const first = await addUkStore(database.db, "ms-dup-a", {
			chainId: chains.B,
			name: "Aldi Bethnal Green",
			address: "London",
		});
		const again = await addUkStore(database.db, "ms-dup-a", {
			chainId: chains.B,
			name: "  aldi   bethnal GREEN ",
			address: "london",
		});
		const other = await addUkStore(database.db, "ms-dup-b", {
			chainId: chains.B,
			name: "Aldi Bethnal Green",
			address: "London ",
		});
		expect(again.id).toBe(first.id);
		expect(other.id).toBe(first.id);
		const rows = await database.db
			.select()
			.from(store)
			.where(eq(store.chainId, chains.B));
		expect(
			rows.filter((r) => r.name.toLowerCase() === "aldi bethnal green"),
		).toHaveLength(1);
		const mine = await listMyStores(database.db, "ms-dup-a", "GB");
		expect(mine.stores.map((s) => s.id)).toEqual([first.id]);
		const theirs = await listMyStores(database.db, "ms-dup-b", "GB");
		expect(theirs.stores.map((s) => s.id)).toEqual([first.id]);
		// Another address is another Store.
		const elsewhere = await addUkStore(database.db, "ms-dup-a", {
			chainId: chains.B,
			name: "Aldi Bethnal Green",
			address: "2 Cambridge Heath Road",
		});
		expect(elsewhere.id).not.toBe(first.id);
	});

	test("stores.pick-per-country: searchStores filters by Chain, settlement and text", async () => {
		const byChain = await searchStores(database.db, {
			country: "GB",
			chainId: chains.B,
		});
		expect(byChain.every((s) => s.chain.id === chains.B)).toBe(true);
		expect(byChain.map((s) => s.id)).toContain(stores.B);

		const sofia = await searchStores(database.db, {
			country: "BG",
			settlement: "68134",
		});
		expect(sofia.map((s) => s.id).sort()).toEqual(
			[stores.sofiaKaufland, stores.sofiaLidl].sort(),
		);
		const settlements = await listSettlements(database.db, "BG");
		expect(
			settlements.find((s) => s.code === "68134")?.stores,
		).toBeGreaterThanOrEqual(2);

		const text = await searchStores(database.db, {
			country: "GB",
			q: "dalston",
		});
		expect(text.map((s) => s.id)).toEqual([stores.C]);
		const none = await searchStores(database.db, { country: "GB", q: "100%_" });
		expect(none).toEqual([]);
	});

	test("stores.pick-per-country: removing a Store takes it out of My stores only", async () => {
		const queue = fakeQueue();
		await addMyStore(database.db, "ms-rm", stores.A, queue);
		await addMyStore(database.db, "ms-rm", stores.B, queue);
		await removeMyStore(database.db, "ms-rm", stores.A);
		const mine = await listMyStores(database.db, "ms-rm", "GB");
		expect(mine.stores.map((s) => s.id)).toEqual([stores.B]);
		const [still] = await database.db
			.select()
			.from(store)
			.where(eq(store.id, stores.A));
		expect(still).toBeDefined();
	});

	test("stores.loyalty-cards: a card is held and then released", async () => {
		await setLoyaltyCard(database.db, "ms-card", chains.A, true);
		let cards = (await listMyStores(database.db, "ms-card", "GB")).cards;
		expect(cards.find((c) => c.chainId === chains.A)).toMatchObject({
			cardName: "Clubcard",
			held: true,
		});
		expect(cards.find((c) => c.chainId === chains.C)).toMatchObject({
			cardName: "Nectar",
			held: false,
		});
		await setLoyaltyCard(database.db, "ms-card", chains.A, false);
		cards = (await listMyStores(database.db, "ms-card", "GB")).cards;
		expect(cards.find((c) => c.chainId === chains.A)?.held).toBe(false);
	});

	test("stores.loyalty-cards: a Chain without a loyalty_card_name is refused", async () => {
		await expect(
			setLoyaltyCard(database.db, "ms-card", chains.B, true),
		).rejects.toMatchObject({ status: 400, code: "no_loyalty_card" });
		const cards = (await listMyStores(database.db, "ms-card", "GB")).cards;
		expect(cards.some((c) => c.chainId === chains.B)).toBe(false);
	});

	test("split.max-stores-setting: N defaults to 2 and only 1 to 5 is accepted", async () => {
		expect((await listMyStores(database.db, "ms-n", "GB")).maxStores).toBe(2);
		await setSplitSettings(database.db, "ms-n", { maxStores: 3 });
		expect((await listMyStores(database.db, "ms-n", "GB")).maxStores).toBe(3);
		await expect(
			setSplitSettings(database.db, "ms-n", { maxStores: 6 }),
		).rejects.toMatchObject({ status: 400 });
		await expect(
			setSplitSettings(database.db, "ms-n", { maxStores: 0 }),
		).rejects.toMatchObject({ status: 400 });
		expect((await listMyStores(database.db, "ms-n", "GB")).maxStores).toBe(3);
	});

	test("split.min-saving-setting: the Minimum saving defaults to 500 per Country and refuses a negative amount", async () => {
		expect(
			(await listMyStores(database.db, "ms-min", "GB")).minSavingMinor,
		).toBe(500);
		await setSplitSettings(database.db, "ms-min", {
			country: "GB",
			minSavingMinor: 750,
		});
		expect(
			(await listMyStores(database.db, "ms-min", "GB")).minSavingMinor,
		).toBe(750);
		expect(
			(await listMyStores(database.db, "ms-min", "BG")).minSavingMinor,
		).toBe(500);
		await expect(
			setSplitSettings(database.db, "ms-min", {
				country: "GB",
				minSavingMinor: -1,
			}),
		).rejects.toMatchObject({ status: 400 });
	});

	test("stores.pick-per-country: each write publishes storeKeys.all and splitKeys.all to the owner's sub inside its transaction", async () => {
		const listen = await listenEvents(database.url);
		try {
			await addMyStore(database.db, "ms-rt", stores.C, fakeQueue());
			await setLoyaltyCard(database.db, "ms-rt", chains.A, true);
			await setSplitSettings(database.db, "ms-rt", { maxStores: 4 });
			await removeMyStore(database.db, "ms-rt", stores.C);
			const mine = () => listen.events.filter((e) => e.to === "ms-rt");
			expect(await eventually(() => mine().length === 4)).toBe(true);
			for (const e of mine())
				expect(e.event.keys).toEqual([[...storeKeys.all], [...splitKeys.all]]);
			// A refused write tells no one.
			await expect(
				setLoyaltyCard(database.db, "ms-rt", chains.B, true),
			).rejects.toThrow();
			await Bun.sleep(100);
			expect(mine()).toHaveLength(4);
		} finally {
			await listen.close();
		}
	});
});
