/**
 * runView against the fixture day (src/test/explore-data.ts): filters,
 * groups, pivots, sorting, paging, the empty answer, stale Prices and the
 * statement timeout (explore.*; contracts/view.md).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { sql } from "drizzle-orm";

import { addDays } from "#/lib/dates";
import type {
	GroupRow,
	PivotCell,
	PriceRow,
	ViewAnswer,
} from "#/lib/explore-rows";
import { type ViewInput, ViewSchema } from "#/lib/view";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture, type ExploreFixture } from "#/test/explore-data";
import { questions } from "#/test/questions";
import type { Shopper } from "../agent/shopper.server";
import { checkViewKeys, unknownViewKeys } from "./catalog.server";
import { ViewError } from "./errors.server";
import { runView } from "./run-view.server";

let database: SeededDatabase;
let fixture: ExploreFixture;

const shopper: Shopper = {
	sub: "shopper-1",
	username: "shopper@example.com",
	via: "session",
	linked: false,
	ownData: true,
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("explore_view_test");
	fixture = await buildExploreFixture(database.db);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await database?.drop();
});

const run = (view: ViewInput, opts: { timeoutMs?: number } = {}) =>
	runView(database.db, shopper, ViewSchema.parse(view), opts);
const prices = async (view: ViewInput) =>
	(await run({ show: "prices", pageSize: 500, ...view })).rows as PriceRow[];
const groups = async (view: ViewInput) => (await run(view)).rows as GroupRow[];
const q = () => questions({ gb: fixture.gbToday, bg: fixture.bgToday });
const view = (n: number): ViewInput => {
	const found = q().find((x) => x.n === n);
	if (!found) throw new Error(`no question ${n}`);
	return found.view;
};

describe.skipIf(!testAdminUrl)("runView", () => {
	test("explore.filters: each filter narrows to the expected rows", async () => {
		const all = await prices({ countries: ["GB"] });
		const tesco = await prices({ countries: ["GB"], chains: ["gb-tesco"] });
		expect(tesco.length).toBeGreaterThan(0);
		expect(tesco.length).toBeLessThan(all.length);
		expect(tesco.every((r) => r.chain === "gb-tesco")).toBe(true);

		const k1 = await prices({ countries: ["BG"], stores: [fixture.stores.k1] });
		expect(new Set(k1.map((r) => r.storeId ?? "chain-wide"))).toEqual(
			new Set([fixture.stores.k1, "chain-wide"]),
		);
		expect(k1.every((r) => r.chain === "bg-kaufland")).toBe(true);

		const drinks = await prices({ countries: ["GB"], categories: ["drinks"] });
		expect(drinks.every((r) => r.category === "drinks")).toBe(true);
		expect(drinks).toHaveLength(10);

		const butter = await prices({ types: ["butter-250g"] });
		expect(butter.every((r) => r.type === "butter-250g")).toBe(true);

		const lurpak = await prices({ brands: ["LURPAK"] });
		expect(lurpak.map((r) => r.chain).sort()).toEqual(["gb-asda", "gb-lidl"]);

		const cards = await prices({ kinds: ["card"] });
		expect(cards.map((r) => r.productName).sort()).toEqual([
			"Tesco Mature Cheddar 400g",
			"Tesco Orange Juice 1L",
			"Tesco Semi Skimmed Milk 2 Pints",
		]);

		const glovo = await prices({ sources: ["glovo-kaufland"] });
		expect(glovo.every((r) => r.source === "glovo-kaufland")).toBe(true);
		const online = await prices({ countries: ["BG"], sourceKinds: ["online"] });
		expect(online.every((r) => r.online)).toBe(true);
		expect(online).toHaveLength(3);

		const bread = await prices({ q: "ХЛЯБ ДОБРУДЖА" });
		expect(bread.map((r) => r.chain).sort()).toEqual([
			"bg-billa",
			"bg-kaufland",
			"bg-lidl",
		]);
		// Four Greek yoghurts, one of them with a Promo price too.
		const byType = await prices({ q: "greek" });
		expect(byType.length).toBe(5);

		const week = await prices({
			countries: ["GB"],
			kinds: ["promo"],
			when: { from: fixture.gbToday, to: fixture.gbToday },
		});
		// The closed Tesco butter promo ended five days ago.
		expect(week.map((r) => r.productName).sort()).toEqual([
			"Emporium Mature Cheddar 400g",
			"Milbona Greek Yoghurt 500g",
		]);
	});

	test("explore.group-and-sort: groups give count, min, median and max unit price with unit as the last key", async () => {
		const rows = await groups(view(3));
		expect(rows.map((r) => [r.key.chain, r.minUnit])).toEqual([
			["gb-asda", 72.62],
			["gb-tesco", 114.44],
			["gb-aldi", 127.64],
			["gb-lidl", 131.16],
			["gb-sainsburys", 145.25],
		]);
		const tesco = rows.find((r) => r.key.chain === "gb-tesco");
		expect(tesco).toMatchObject({
			count: 2,
			minUnit: 114.44,
			medianUnit: 125.44,
			maxUnit: 136.44,
			unit: "L",
			currency: "GBP",
		});
		expect(Object.keys(tesco?.key ?? {})).toEqual(["chain", "unit"]);
		expect(tesco?.label.chain).toBe("Tesco");

		const promos = await groups(view(4));
		expect(promos.map((r) => [r.key.chain, r.minUnit, r.unit])).toEqual([
			["gb-lidl", 210, "kg"],
			["gb-aldi", 747.5, "kg"],
			["gb-tesco", 840, "kg"],
		]);
	});

	test("explore.filters: rows, groups and pivot cells carry the Bulgarian Product type name", async () => {
		const MILK_BG = "Прясно мляко от 2 % до 3.6 % 1 л";
		const milk = await prices({ types: ["fresh-milk-3-1l"] });
		expect(milk.length).toBeGreaterThan(0);
		expect(milk.every((r) => r.typeNameBg === MILK_BG)).toBe(true);
		expect(milk.every((r) => r.typeName === "fresh milk 3%, 1 L")).toBe(true);

		const byType = await groups({
			show: "groups",
			countries: ["BG"],
			types: ["fresh-milk-3-1l"],
			groupBy: ["type", "category"],
		});
		expect(byType[0]?.label.type).toBe("fresh milk 3%, 1 L");
		expect(byType[0]?.labelBg.type).toBe(MILK_BG);
		expect(byType[0]?.labelBg.category).toBe("Мляко и яйца");

		const cells = (
			await run({
				show: "pivot",
				countries: ["BG"],
				types: ["fresh-milk-3-1l"],
				pivot: { rows: "chain", cols: "type", value: "min" },
			})
		).rows as PivotCell[];
		expect(cells.length).toBeGreaterThan(0);
		expect(cells.every((c) => c.colLabelBg === MILK_BG)).toBe(true);
		expect(cells.every((c) => c.rowLabelBg === c.rowLabel)).toBe(true);
	});

	test("explore.group-and-sort: every column sorts both ways", async () => {
		const keys = [
			"country",
			"chain",
			"store",
			"category",
			"type",
			"product",
			"brand",
			"kind",
			"source",
			"sourceKind",
			"unitPrice",
			"amount",
			"seenFrom",
			"lastSeen",
		] as const;
		for (const by of keys)
			for (const dir of ["asc", "desc"] as const) {
				const rows = await prices({
					countries: ["GB"],
					sort: [{ by, dir }],
				});
				expect(rows.length).toBeGreaterThan(0);
				if (by === "amount") {
					const amounts = rows.map((r) => r.amountMinor);
					const sorted = [...amounts].sort((a, b) =>
						dir === "asc" ? a - b : b - a,
					);
					expect(amounts).toEqual(sorted);
				}
				if (by === "lastSeen") {
					const seen = rows.map((r) => r.lastSeen ?? r.seenFrom);
					const sorted = [...seen].sort((a, b) =>
						dir === "asc" ? a.localeCompare(b) : b.localeCompare(a),
					);
					expect(seen).toEqual(sorted);
				}
			}
		const desc = await groups({
			...view(3),
			sort: [{ by: "max", dir: "desc" }],
		});
		expect(desc[0]?.key.chain).toBe("gb-sainsburys");
		const byCount = await groups({
			...view(3),
			sort: [{ by: "count", dir: "desc" }],
		});
		expect(byCount[0]?.key.chain).toBe("gb-tesco");
	});

	test("explore.pivot: cells hold the chosen value; a cell with two units gives a count and no price", async () => {
		const cells = (await run(view(6))).rows as PivotCell[];
		const cell = (category: string, chain: string) =>
			cells.find((c) => c.row.category === category && c.col === chain);
		expect(cell("drinks", "gb-aldi")).toMatchObject({
			value: 99.5,
			count: 3,
			unit: "L",
			mixedUnits: false,
		});
		expect(cell("drinks", "gb-lidl")?.value).toBe(102.5);
		expect(cell("dairy-eggs", "gb-aldi")).toMatchObject({
			value: null,
			mixedUnits: true,
			unit: null,
		});
		expect(cell("dairy-eggs", "gb-aldi")?.count).toBe(7);
		const counts = (
			await run({
				...view(6),
				pivot: { rows: "category", cols: "chain", value: "count" },
			})
		).rows as PivotCell[];
		expect(
			counts.find((c) => c.row.category === "dairy-eggs" && c.col === "gb-aldi")
				?.value,
		).toBe(7);
	});

	test("explore.no-cross-country-sums: a GB and BG view never sums across Countries", async () => {
		const answer = await run({ show: "groups", groupBy: ["kind"] });
		expect(answer.view.groupBy).toEqual(["country", "kind"]);
		const rows = answer.rows as GroupRow[];
		for (const row of rows) {
			expect(row.key.country === "GB" || row.key.country === "BG").toBe(true);
			expect(row.currency).toBe(row.key.country === "GB" ? "GBP" : "EUR");
		}
		expect(rows[0]?.key.country).toBe("BG");
		const pivot = await run({
			show: "pivot",
			pivot: { rows: "kind", cols: "sourceKind", value: "min" },
		});
		const cells = pivot.rows as PivotCell[];
		expect(
			cells.every((c) => c.row.country === "GB" || c.row.country === "BG"),
		).toBe(true);
		expect(Object.keys(cells[0]?.row ?? {})).toEqual(["country", "kind"]);
		expect(
			ViewSchema.safeParse({ show: "index", countries: ["GB", "BG"] }).success,
		).toBe(false);
	});

	test("explore.filters: a view that matches nothing names the filter that emptied it", async () => {
		const answer = await run({
			show: "prices",
			countries: ["BG"],
			categories: ["bakery"],
			kinds: ["card"],
		});
		expect(answer.rows).toEqual([]);
		expect(answer.emptiedBy).toBe("kinds");
		const byChain = await run({
			show: "groups",
			countries: ["BG"],
			chains: ["bg-ebag"],
			groupBy: ["chain"],
		});
		expect(byChain.emptiedBy).toBe("chains");
		const full = await run({ show: "prices", countries: ["GB"] });
		expect(full.emptiedBy).toBeNull();
	});

	test("explore.filters: stale Prices are flagged and stale include, exclude and only work", async () => {
		const included = await prices({ types: ["butter-250g"] });
		const stale = included.filter((r) => r.stale);
		expect(stale.map((r) => r.productName)).toEqual(["Anchor Butter 250g"]);
		const excluded = await prices({ types: ["butter-250g"], stale: "exclude" });
		expect(excluded).toHaveLength(included.length - 1);
		expect(excluded.some((r) => r.stale)).toBe(false);
		const only = await prices({ countries: ["BG"], stale: "only" });
		expect(only.map((r) => [r.chain, r.source, r.amountMinor])).toEqual([
			["bg-kaufland", "glovo-kaufland", 99],
		]);
	});

	test("explore.suspect-prices: a Price over 10 times off its Product type's median is flagged and left out of groups and pivot unless asked for", async () => {
		const butter = { countries: ["GB" as const], types: ["butter-250g"] };
		const byType = { groupBy: ["type" as const] };
		const before = await groups({ show: "groups", ...butter, ...byType });
		const cell = await run({
			show: "pivot",
			...butter,
			pivot: { rows: "type", cols: "country", value: "max" },
		});
		// A 250 g pack read as 2.5 g: £2.10 becomes £840/kg, 100 times the median.
		const [row] = (await database.db.execute(sql`
			insert into product (chain_id, code, name, size_quantity, size_unit, product_type_id)
			values (${fixture.chainIds["gb-tesco"]}::uuid, 'suspect-butter', 'Misread Butter 250g', 2.5, 'g',
				(select id from product_type where slug = 'butter-250g'))
			returning id`)) as unknown as Array<{ id: string }>;
		if (!row) throw new Error("no suspect Product");
		await database.db.execute(sql`
			insert into price (product_id, source_id, kind, amount_minor, seen_from, last_seen_on)
			values (${row.id}::uuid, (select id from source where slug = 'tesco-xapi'), 'shelf', 210,
				${addDays(fixture.gbToday, -5)}::date, ${fixture.gbToday}::date)`);
		try {
			expect(await groups({ show: "groups", ...butter, ...byType })).toEqual(
				before,
			);
			expect(
				(
					await run({
						show: "pivot",
						...butter,
						pivot: { rows: "type", cols: "country", value: "max" },
					})
				).rows,
			).toEqual(cell.rows);
			const kept = await groups({
				show: "groups",
				...butter,
				...byType,
				suspect: "include",
			});
			expect(kept[0]?.count).toBe((before[0]?.count ?? 0) + 1);
			expect(kept[0]?.maxUnit).toBe(84000);

			const shown = await prices({ ...butter });
			expect(shown.some((r) => r.productName === "Misread Butter 250g")).toBe(
				false,
			);
			expect(shown.every((r) => r.suspect === false)).toBe(true);
			const only = await prices({ countries: ["GB"], suspect: "only" });
			expect(
				only.map((r) => [r.productName, r.unitPriceMinor, r.suspect]),
			).toEqual([["Misread Butter 250g", 84000, true]]);
		} finally {
			await database.db.execute(
				sql`delete from price where product_id = ${row.id}::uuid`,
			);
			await database.db.execute(
				sql`delete from product where id = ${row.id}::uuid`,
			);
		}
	});

	test("explore.filters: current Prices and their stale flag and last seen day equal 001's price_status", async () => {
		// Edge rows: a snapshot Price last seen long ago (its Run decides), a
		// leaflet Price kept fresh by its end date, partial Prices at and past
		// the freshness limit (2 days), and Prices not yet seen or not yet valid.
		const edges: Array<{
			chain: string;
			source: string;
			seenFrom: number;
			lastSeen: number | null;
			validFrom?: number;
			validTo?: number;
		}> = [
			{ chain: "bg-lidl", source: "kzp-file", seenFrom: -40, lastSeen: -30 },
			{
				chain: "bg-lidl",
				source: "lidl-bg-offers",
				seenFrom: -40,
				lastSeen: -30,
				validTo: 2,
			},
			{ chain: "gb-tesco", source: "tesco-xapi", seenFrom: -9, lastSeen: -2 },
			{ chain: "gb-tesco", source: "tesco-xapi", seenFrom: -9, lastSeen: -3 },
			{ chain: "gb-tesco", source: "tesco-xapi", seenFrom: -9, lastSeen: null },
			{ chain: "gb-tesco", source: "tesco-xapi", seenFrom: 1, lastSeen: 1 },
			{
				chain: "gb-tesco",
				source: "tesco-xapi",
				seenFrom: -9,
				lastSeen: 0,
				validFrom: 1,
			},
		];
		const added: string[] = [];
		for (const [i, e] of edges.entries()) {
			const day = e.chain.startsWith("gb") ? fixture.gbToday : fixture.bgToday;
			const at = (n: number) => addDays(day, n);
			const [row] = (await database.db.execute(sql`
				insert into product (chain_id, code, name, size_quantity, size_unit)
				values (${fixture.chainIds[e.chain]}::uuid, ${`edge-${i}`}, ${`Edge ${i}`}, 1000, 'g')
				returning id`)) as unknown as Array<{ id: string }>;
			if (!row) throw new Error("no edge Product");
			added.push(row.id);
			await database.db.execute(sql`
				insert into price (product_id, store_id, source_id, kind, amount_minor,
					seen_from, last_seen_on, valid_from, valid_to)
				values (${row.id}::uuid, ${e.source === "kzp-file" ? fixture.stores.l1 : null}::uuid,
					(select id from source where slug = ${e.source}), 'shelf', 100,
					${at(e.seenFrom)}::date, ${e.lastSeen === null ? null : at(e.lastSeen)}::date,
					${e.validFrom === undefined ? null : at(e.validFrom)}::date,
					${e.validTo === undefined ? null : at(e.validTo)}::date)`);
		}
		const rows = await prices({});
		const status = (await database.db.execute(sql`
			select price_id::int as id, fresh, last_sighting::text as last_sighting
			from price_status(${fixture.gbToday}::date, ${fixture.gbToday}::date) where country_code = 'GB' and valid
			union all
			select price_id::int, fresh, last_sighting::text
			from price_status(${fixture.bgToday}::date, ${fixture.bgToday}::date) where country_code = 'BG' and valid
		`)) as unknown as Array<{
			id: number;
			fresh: boolean;
			last_sighting: string | null;
		}>;
		const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;
		expect(
			rows
				.map((r) => ({
					id: r.priceId,
					fresh: !r.stale,
					last_sighting: r.lastSeen,
				}))
				.sort(byId),
		).toEqual(status.sort(byId));
		expect(status.some((r) => !r.fresh)).toBe(true);
		await database.db.execute(sql`
			delete from price where product_id in (${sql.join(
				added.map((id) => sql`${id}::uuid`),
				sql`, `,
			)})`);
		await database.db.execute(
			sql`delete from product where code like 'edge-%'`,
		);
	});

	test("explore.filters: prices pages by keyset and a cursor from another view answers bad_cursor", async () => {
		const first = await run(view(7));
		const page1 = first.rows as PriceRow[];
		expect(page1).toHaveLength(5);
		expect(page1[0]?.storeName).toBe("Kaufland Sofia Mladost");
		expect(page1[0]?.mayIncludeCard).toBe(true);
		expect(first.nextCursor).not.toBeNull();
		const second = await run({ ...view(7), cursor: first.nextCursor ?? "" });
		const page2 = second.rows as PriceRow[];
		expect(page2.map((r) => r.amountMinor)).toEqual([199, 249]);
		expect(second.nextCursor).toBeNull();
		const whole = await prices({ ...view(7), pageSize: 500 });
		expect([...page1, ...page2]).toEqual(whole);
		for (let i = 1; i < whole.length; i++)
			expect(whole[i]?.unitPriceMinor ?? 0).toBeGreaterThanOrEqual(
				whole[i - 1]?.unitPriceMinor ?? 0,
			);

		const err = await run({
			show: "prices",
			countries: ["GB"],
			cursor: first.nextCursor ?? "",
		}).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ViewError);
		expect((err as ViewError).code).toBe("bad_cursor");
		const junk = await run({ ...view(7), cursor: "not-a-cursor" }).catch(
			(e: unknown) => e,
		);
		expect((junk as ViewError).code).toBe("bad_cursor");
	});

	test("explore.filters: a BG prices View sorted by store and product pages to the same rows as one page", async () => {
		const bg: ViewInput = {
			show: "prices",
			countries: ["BG"],
			sort: [
				{ by: "store", dir: "asc" },
				{ by: "product", dir: "asc" },
			],
		};
		const whole = await prices({ ...bg, pageSize: 500 });
		expect(whole.length).toBeGreaterThan(3);
		const paged: PriceRow[] = [];
		let cursor: string | null = null;
		do {
			const page: ViewAnswer = await run({
				...bg,
				pageSize: 3,
				...(cursor ? { cursor } : {}),
			});
			paged.push(...(page.rows as PriceRow[]));
			cursor = page.nextCursor;
		} while (cursor);
		expect(paged).toEqual(whole);
	});

	test("agent.self-describing: filter keys that name no Chain, Category, Product type, Source or Store are listed", async () => {
		const known = ViewSchema.parse({
			show: "prices",
			chains: ["gb-tesco"],
			categories: ["dairy-eggs"],
			types: ["butter-250g"],
			stores: [fixture.stores.k1],
		});
		expect(await unknownViewKeys(database.db, known)).toEqual([]);
		for (const question of q())
			expect(
				await unknownViewKeys(database.db, ViewSchema.parse(question.view)),
			).toEqual([]);
		const typo = ViewSchema.parse({
			show: "prices",
			chains: ["gb-tesco", "gb-nosuch"],
			categories: ["dairy"],
			types: ["butter-250g", "no-such-type"],
			sources: ["no-such-source"],
			stores: ["00000000-0000-4000-8000-000000000000"],
		});
		expect(await unknownViewKeys(database.db, typo)).toEqual([
			{ key: "chains", value: "gb-nosuch" },
			{ key: "stores", value: "00000000-0000-4000-8000-000000000000" },
			{ key: "categories", value: "dairy" },
			{ key: "types", value: "no-such-type" },
			{ key: "sources", value: "no-such-source" },
		]);
	});

	test("explore.view-in-link: a link's unknown keys are named with the key each most likely meant", async () => {
		const typo = ViewSchema.parse({
			show: "prices",
			countries: ["GB"],
			chains: ["gb-tecso"],
			categories: ["dairy"],
			stores: ["00000000-0000-4000-8000-000000000000"],
		});
		expect(await checkViewKeys(database.db, typo)).toEqual([
			{ key: "chains", value: "gb-tecso", suggestion: "gb-tesco" },
			{
				key: "stores",
				value: "00000000-0000-4000-8000-000000000000",
				suggestion: null,
			},
			{ key: "categories", value: "dairy", suggestion: "dairy-eggs" },
		]);
		expect(await checkViewKeys(database.db, ViewSchema.parse(view(4)))).toEqual(
			[],
		);
	});

	test("explore.filters: a query over the statement timeout answers view_too_large", async () => {
		const locker = new SQL({ url: database.url, max: 1 });
		const reserved = await locker.reserve();
		try {
			await reserved`begin`;
			await reserved`lock table price in access exclusive mode`;
			const err = await run(
				{ show: "prices", countries: ["GB"] },
				{ timeoutMs: 300 },
			).catch((e: unknown) => e);
			expect(err).toBeInstanceOf(ViewError);
			expect((err as ViewError).code).toBe("view_too_large");
			expect((err as ViewError).status).toBe(422);
		} finally {
			await reserved`rollback`;
			reserved.release();
			await locker.close();
		}
	});

	test("explore.filters: the answer carries the normalised View, columns and asOf", async () => {
		const answer: ViewAnswer = await run({
			show: "prices",
			countries: ["GB"],
			chains: ["gb-tesco", "gb-aldi"],
		});
		expect(answer.view.chains).toEqual(["gb-aldi", "gb-tesco"]);
		expect(answer.columns.map((c) => c.key)).toContain("unitPriceMinor");
		expect(answer.cardsHeld).toEqual([]);
		expect(answer.ignored).toEqual([]);
		expect(Number.isNaN(Date.parse(answer.asOf))).toBe(false);
		const row = (answer.rows as PriceRow[]).find(
			(r) =>
				r.productName === "Tesco Semi Skimmed Milk 2 Pints" &&
				r.kind === "shelf",
		);
		expect(row).toMatchObject({
			amountMinor: 155,
			unitPriceMinor: 136.44,
			unit: "L",
			sizeLabel: "1136 ml",
			online: true,
			needsCard: false,
			stale: false,
			seenTo: null,
		});
		const loose = await prices({ q: "mixed eggs" });
		expect(loose[0]).toMatchObject({
			unitPriceMinor: null,
			unit: null,
			sizeLabel: null,
		});
	});
});
