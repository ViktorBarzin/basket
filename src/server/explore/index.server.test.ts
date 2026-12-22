/**
 * The Price index against the fixture day: type_best live and stored,
 * size band, stale Prices, Store scope, the as-of fallback, the refresh
 * and "my cards" (index.*; research R2, R3).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { sql } from "drizzle-orm";

import { app } from "#/app.config";
import { addDays } from "#/lib/dates";
import type { PriceIndexRow } from "#/lib/explore-rows";
import { type ViewInput, ViewSchema } from "#/lib/view";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture, type ExploreFixture } from "#/test/explore-data";
import type { Shopper } from "../agent/shopper.server";
import { staleChains } from "./index.server";
import { refreshIndex } from "./refresh.server";
import { runView } from "./run-view.server";

let database: SeededDatabase;
let fixture: ExploreFixture;
let listen: SQL;
const events: { to: string | null; event: { keys: unknown[] } }[] = [];

const shopper: Shopper = {
	sub: "index-shopper",
	username: "index@example.com",
	via: "session",
	linked: false,
	ownData: true,
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("explore_index_test");
	fixture = await buildExploreFixture(database.db);
	listen = new SQL({ url: database.url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload)),
	);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listen?.close();
	await database?.drop();
});

const index = async (view: ViewInput, who: Shopper = shopper) =>
	(
		await runView(
			database.db,
			who,
			ViewSchema.parse({ show: "index", ...view }),
		)
	).rows as PriceIndexRow[];
const cell = (rows: PriceIndexRow[], category: string, chain: string) =>
	rows.find((r) => r.category === category && r.chain === chain);

type BestRow = Record<string, unknown>;
const live = async (country: string, day: string) =>
	(await database.db.execute(sql`
		select chain_id, product_type_id, best_unit_no_card, best_unit_with_card,
			price_id_no_card, price_id_with_card, store_count
		from type_best(${country}, ${day}::date, null)
		order by chain_id, product_type_id`)) as unknown as BestRow[];

describe.skipIf(!testAdminUrl)("the Price index", () => {
	test("index.per-chain-per-category: the dairy grid matches the hand-worked index (question 1)", async () => {
		const rows = await index({ countries: ["GB"], categories: ["dairy-eggs"] });
		const total = (chain: string) =>
			cell(rows, "dairy-eggs", chain)?.totalMinor;
		expect(total("gb-aldi")).toBe(1074);
		expect(total("gb-lidl")).toBe(1128);
		expect(total("gb-asda")).toBe(1143);
		expect(total("gb-tesco")).toBe(1234);
		expect(rows.filter((r) => r.cheapest).map((r) => r.chain)).toEqual([
			"gb-aldi",
		]);
		expect(rows.map((r) => r.chain)).toEqual([
			"gb-aldi",
			"gb-lidl",
			"gb-asda",
			"gb-tesco",
			"gb-sainsburys",
		]);
		expect(cell(rows, "dairy-eggs", "gb-lidl")?.vsCheapestPct).toBe(5);
		expect(
			rows.every((r) => r.currency === "GBP" && r.day === fixture.gbToday),
		).toBe(true);
	});

	test("index.like-for-like: a Chain under minCoverage is shown unranked with its coverage", async () => {
		const rows = await index({ countries: ["GB"], categories: ["dairy-eggs"] });
		expect(cell(rows, "dairy-eggs", "gb-sainsburys")).toMatchObject({
			typesPriced: 1,
			typesInCategory: 5,
			ranked: false,
			rank: null,
			totalMinor: null,
		});
		expect(cell(rows, "dairy-eggs", "gb-asda")).toMatchObject({
			typesPriced: 4,
			sharedTypes: 4,
			ranked: true,
		});
		// Asda prices no eggs, so the shared list the total covers has none.
		const shared = cell(rows, "dairy-eggs", "gb-aldi")?.shared ?? [];
		expect(shared).toHaveLength(4);
		expect(shared.some((slug) => slug.includes("egg"))).toBe(false);
	});

	test("index.per-chain-per-category: a Product outside its type's size band does not count", async () => {
		const [row] = (await database.db.execute(sql`
			select t.best_unit_no_card from type_best('GB', ${fixture.gbToday}::date, null) t
			join product_type pt on pt.id = t.product_type_id
			join chain c on c.id = t.chain_id
			where pt.slug = 'butter-250g' and c.slug = 'tesco'`)) as unknown as Array<{
			best_unit_no_card: string;
		}>;
		// 900 per kg from the 250 g pack; the 1 kg pack at 700 is outside the band.
		expect(Number(row?.best_unit_no_card)).toBe(900);
	});

	test("index.per-chain-per-category: a stale Price never enters an index", async () => {
		const rows = await index({ countries: ["BG"], categories: ["bakery"] });
		// Kaufland's standard bread is 79 in-store; the stale Online 99 is ignored either way,
		// and Sainsbury's stale butter leaves it with milk only.
		expect(cell(rows, "bakery", "bg-kaufland")?.totalMinor).toBe(469);
		const gb = await index({ countries: ["GB"], categories: ["dairy-eggs"] });
		expect(cell(gb, "dairy-eggs", "gb-sainsburys")?.typesPriced).toBe(1);
	});

	test("index.per-chain-per-category: a Chain whose Prices are all stale is left out of the grid and named with its last seen day", async () => {
		expect(await staleChains(database.db, "GB", fixture.gbToday)).toEqual([]);
		const aged = addDays(fixture.gbToday, -5);
		const asda = sql`product_id in (select id from product where chain_id = ${fixture.chainIds["gb-asda"]}::uuid)`;
		const before = (await database.db.execute(
			sql`select id, last_seen_on::text as last_seen_on from price where ${asda} and seen_to is null`,
		)) as unknown as Array<{ id: number; last_seen_on: string | null }>;
		await database.db.execute(
			sql`update price set last_seen_on = ${aged}::date where ${asda} and seen_to is null`,
		);
		try {
			const grid = await index({ countries: ["GB"] });
			expect(grid.some((r) => r.chain === "gb-asda")).toBe(false);
			expect(await staleChains(database.db, "GB", fixture.gbToday)).toEqual([
				{ chain: "gb-asda", chainName: "Asda", lastSeen: aged },
			]);
			expect(await staleChains(database.db, "BG", fixture.bgToday)).toEqual([]);
		} finally {
			for (const row of before)
				await database.db.execute(
					sql`update price set last_seen_on = ${row.last_seen_on}::date where id = ${row.id}`,
				);
		}
	});

	test("index.per-chain-per-category: a leaflet Price counts only when the Chain has no other kind (question 8)", async () => {
		const rows = await index({ countries: ["BG"], categories: ["bakery"] });
		expect(cell(rows, "bakery", "bg-lidl")?.totalMinor).toBe(477);
		expect(cell(rows, "bakery", "bg-billa")?.totalMinor).toBe(516);
		expect(rows.find((r) => r.cheapest)?.chain).toBe("bg-kaufland");
		expect(rows.every((r) => r.currency === "EUR")).toBe(true);
	});

	test("index.per-chain-per-category: a view with Stores uses only those Stores and Chain-wide Prices", async () => {
		const rows = await index({
			countries: ["BG"],
			categories: ["bakery"],
			stores: [fixture.stores.k1, fixture.stores.l1, fixture.stores.b1],
		});
		// Kaufland white bread is 89 at K1 (178 per kg), not 85 at K2: 133.5 + 142.5 + 120 + 79.
		expect(cell(rows, "bakery", "bg-kaufland")?.totalMinor).toBe(475);
		expect(rows.find((r) => r.cheapest)?.chain).toBe("bg-kaufland");
	});

	test("index.per-chain-per-category: type_best live equals chain_type_best after index.refresh, which publishes indexKeys.all to null", async () => {
		events.length = 0;
		const written = await refreshIndex(database.db, "GB", fixture.gbToday);
		const before = await live("GB", fixture.gbToday);
		expect(written).toBe(before.length);
		const stored = (await database.db.execute(sql`
			select chain_id, product_type_id, best_unit_no_card, best_unit_with_card,
				price_id_no_card, price_id_with_card, store_count
			from chain_type_best where country_code = 'GB' and day = ${fixture.gbToday}::date
			order by chain_id, product_type_id`)) as unknown as BestRow[];
		const norm = (rows: BestRow[]) =>
			rows.map((r) => ({
				...r,
				best_unit_no_card:
					r.best_unit_no_card === null ? null : Number(r.best_unit_no_card),
				best_unit_with_card:
					r.best_unit_with_card === null ? null : Number(r.best_unit_with_card),
				price_id_no_card:
					r.price_id_no_card === null ? null : Number(r.price_id_no_card),
				price_id_with_card:
					r.price_id_with_card === null ? null : Number(r.price_id_with_card),
			}));
		expect(norm(stored)).toEqual(norm(before));
		// A second refresh replaces the day instead of adding to it.
		expect(await refreshIndex(database.db, "GB", fixture.gbToday)).toBe(
			written,
		);
		await Bun.sleep(200);
		expect(
			events.some(
				(e) =>
					e.to === null &&
					JSON.stringify(e.event.keys) === '[["prices","index"]]',
			),
		).toBe(true);
		const rows = await index({ countries: ["GB"], categories: ["dairy-eggs"] });
		expect(cell(rows, "dairy-eggs", "gb-aldi")?.totalMinor).toBe(1074);
	});

	test("index.per-chain-per-category: with no rows for the asked day the grid uses the latest earlier day and says so", async () => {
		const yesterday = addDays(fixture.bgToday, -1);
		await refreshIndex(database.db, "BG", yesterday);
		const rows = await index({ countries: ["BG"], categories: ["bakery"] });
		expect(rows.length).toBeGreaterThan(0);
		expect(rows.every((r) => r.day === yesterday)).toBe(true);
	});

	test("index.per-chain-per-category: a Country with no index answers no rows and blames no filter", async () => {
		const answer = await runView(
			database.db,
			shopper,
			ViewSchema.parse({
				show: "index",
				countries: ["GB"],
				day: addDays(fixture.gbToday, -300),
			}),
		);
		expect(answer.rows).toEqual([]);
		expect(answer.emptiedBy).toBeNull();
	});

	test("index.cards-toggle: with a Clubcard on file, Tesco's rows use Card prices and set usesCardPrices (question 2)", async () => {
		await database.db.execute(sql`
			insert into loyalty_card (owner_sub, chain_id)
			values (${shopper.sub}, ${fixture.chainIds["gb-tesco"] ?? ""}::uuid)`);
		const off = await index({ countries: ["GB"] });
		expect(off.find((r) => r.category === "drinks" && r.cheapest)?.chain).toBe(
			"gb-aldi",
		);
		expect(cell(off, "drinks", "gb-tesco")?.totalMinor).toBe(477);

		const on = await runView(
			database.db,
			shopper,
			ViewSchema.parse({ show: "index", countries: ["GB"], cards: true }),
		);
		expect(on.cardsHeld).toEqual(["gb-tesco"]);
		const rows = on.rows as PriceIndexRow[];
		expect(cell(rows, "drinks", "gb-tesco")).toMatchObject({
			totalMinor: 437,
			usesCardPrices: true,
			cheapest: true,
		});
		expect(cell(rows, "dairy-eggs", "gb-tesco")?.totalMinor).toBe(1126);
		expect(cell(rows, "dairy-eggs", "gb-aldi")?.usesCardPrices).toBe(false);

		// Another Shopper with no cards sees prices anyone pays.
		const other = await index(
			{ countries: ["GB"], cards: true },
			{ ...shopper, sub: "someone-else" },
		);
		expect(cell(other, "drinks", "gb-tesco")?.usesCardPrices).toBe(false);
	});
});
