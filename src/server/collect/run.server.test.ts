/**
 * The run engine against a real Postgres (TEST_DATABASE_URL) with fake
 * adapters: the Run record, its end states, skipping, the snapshot rerun,
 * abandoned Runs, types.assign and the realtime event.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SQL } from "bun";
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";

import { app } from "#/app.config";
import { todayIn } from "#/lib/dates";
import { priceKeys, sourceKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainPrice,
	fakeAdapter,
	noRoutes,
	yieldAll,
} from "#/test/fake-adapter.server";
import { price, product, productType, run, source } from "../db/schema.server";
import { chainIdBySlug, sourceIdBySlug } from "../db/seed.server";
import { ParseError } from "./errors.server";
import { BATCH_SIZE, runSource } from "./run.server";

let database: SeededDatabase;
let listen: SQL;
let fixtures: string;
const events: { to: string | null; event: { keys: unknown[] } }[] = [];

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("run_test");
	listen = new SQL({ url: database.url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload)),
	);
	fixtures = await mkdtemp(join(tmpdir(), "basket-run-"));
	await writeFile(
		join(fixtures, "page.json"),
		'{"items":[{"code":"a","pence":120}]}',
	);
});

afterAll(async () => {
	if (!testAdminUrl) return;
	await listen.close();
	await database.drop();
	await rm(fixtures, { recursive: true });
});

const fixtureMode = () => ({ kind: "fixtures" as const, dir: fixtures });

async function waitFor(pred: () => boolean, timeoutMs = 5_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!pred()) {
		if (Date.now() > deadline) throw new Error("timed out");
		await Bun.sleep(20);
	}
}

/** The kzp-file Source with one Kaufland milk Price at `amount`. */
const kzpMilk = (amount: number) =>
	fakeAdapter(
		"kzp-file",
		() => yieldAll([{ ...chainPrice("k-1", amount), chainKey: "131129282" }]),
		{ coverage: "snapshot" },
	);

describe.skipIf(!testAdminUrl)("run engine", () => {
	test("collect.records-run: an ok Run counts Prices, changes, new Products and requests", async () => {
		const adapter = fakeAdapter(
			"asda-algolia",
			async function* (ctx) {
				const res = await ctx.http.request({ url: "https://asda.test/page" });
				const body = z
					.object({
						items: z.array(z.object({ code: z.string(), pence: z.number() })),
					})
					.parse(JSON.parse(new TextDecoder().decode(res.body)));
				for (const item of body.items) yield chainPrice(item.code, item.pence);
				yield chainPrice("b", 250, { kind: "promo" });
			},
			{ fixtureKey: () => "page.json" },
		);
		const finished = await runSource({
			db: database.db,
			adapter,
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			forDate: "2026-12-01",
			pricesSeen: 2,
			pricesChanged: 2,
			productsNew: 2,
			itemsSkipped: 0,
			requestsByStatus: { "200": 1 },
			stopStatus: null,
			stopReason: null,
		});
		expect(finished.finishedAt).toBeInstanceOf(Date);
	});

	test("collect.records-run: ok needs at least one Price; none is empty", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("iceland-algolia", () => yieldAll([])),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("empty");
		expect(finished.pricesSeen).toBe(0);
	});

	test("collect.one-attempt-per-run: a 403 ends blocked with stop_status, keeping the Prices seen before", async () => {
		let afterBlock = 0;
		const adapter = fakeAdapter("aldi-search", async function* (ctx) {
			yield chainPrice("aldi-1", 99);
			await ctx.http.request({ url: "https://aldi.test/1" });
			try {
				await ctx.http.request({ url: "https://aldi.test/2" });
			} finally {
				afterBlock += 1;
			}
		});
		const finished = await runSource({
			db: database.db,
			adapter,
			forDate: "2026-12-01",
			mode: { kind: "fixtures", dir: fixtures, forcedStatus: 403 },
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "blocked",
			stopStatus: 403,
			stopReason: "http_403",
			requestsByStatus: { "403": 1 },
			pricesSeen: 1,
		});
		expect(afterBlock).toBe(0);
	});

	test("collect.records-run: an item that fails to parse is skipped and counted", async () => {
		const adapter = fakeAdapter("morrisons-ws", async function* (ctx) {
			yield chainPrice("m-1", 120);
			ctx.skip("no price");
			yield chainPrice("m-2", 0);
			yield chainPrice("", 100);
			yield chainPrice("m-3", 130);
		});
		const finished = await runSource({
			db: database.db,
			adapter,
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			pricesSeen: 2,
			itemsSkipped: 3,
		});
	});

	test.each([
		["a ParseError", new ParseError("items missing")],
		[
			"a zod error",
			(() => {
				const r = z.object({ items: z.array(z.string()) }).safeParse({});
				return r.error;
			})(),
		],
	])("collect.records-run: %s ends failed with parse_error", async (_, err) => {
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("waitrose-content", async function* () {
				yield chainPrice("w-1", 300);
				throw err;
			}),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("failed");
		expect(finished.stopReason).toStartWith("parse_error: ");
	});

	test("collect.london-fallback: egress london with no proxy ends failed egress_unavailable with no request", async () => {
		await database.db
			.update(source)
			.set({ egress: "london" })
			.where(eq(source.slug, "sainsburys-api"));
		let called = false;
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("sainsburys-api", async function* () {
				called = true;
				yield chainPrice("s-1", 100);
			}),
			forDate: "2026-12-01",
			mode: { kind: "live" },
			routes: noRoutes,
			activeTypes: [],
		});
		expect(called).toBe(false);
		expect(finished).toMatchObject({
			outcome: "failed",
			stopReason: "egress_unavailable",
			requestsByStatus: {},
		});
	});

	test("an impersonate Source with no sidecar URL ends failed transport_unavailable", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("tesco-xapi", () => yieldAll([chainPrice("t", 1)])),
			forDate: "2026-12-01",
			mode: { kind: "live" },
			routes: noRoutes,
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "failed",
			stopReason: "transport_unavailable",
		});
	});

	test("collect.records-run: a snapshot Source retry of a day that did not end ok replaces that Run", async () => {
		const sourceId = await sourceIdBySlug(database.db, "kzp-file");
		const failing = fakeAdapter(
			"kzp-file",
			async function* () {
				yield* [];
				throw new ParseError("archive unreadable");
			},
			{ coverage: "snapshot" },
		);
		const first = await runSource({
			db: database.db,
			adapter: failing,
			forDate: "2026-12-05",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(first.outcome).toBe("failed");
		const second = await runSource({
			db: database.db,
			adapter: kzpMilk(110),
			forDate: "2026-12-05",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(second.id).toBe(first.id);
		const runs = await database.db
			.select()
			.from(run)
			.where(and(eq(run.sourceId, sourceId), eq(run.forDate, "2026-12-05")));
		expect(runs.map((r) => r.outcome)).toEqual(["ok"]);
	});

	test("collect.records-run: a snapshot day that ended ok keeps its ok Run when a rerun fails", async () => {
		const sourceId = await sourceIdBySlug(database.db, "kzp-file");
		const ok = await runSource({
			db: database.db,
			adapter: kzpMilk(100),
			forDate: "2026-12-06",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(ok.outcome).toBe("ok");
		const rerun = await runSource({
			db: database.db,
			adapter: fakeAdapter(
				"kzp-file",
				async function* () {
					yield* [];
					throw new ParseError("archive unreadable");
				},
				{ coverage: "snapshot" },
			),
			forDate: "2026-12-06",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(rerun.outcome).toBe("failed");
		expect(rerun.id).not.toBe(ok.id);
		const runs = await database.db
			.select()
			.from(run)
			.where(and(eq(run.sourceId, sourceId), eq(run.forDate, "2026-12-06")));
		expect(runs.find((r) => r.id === ok.id)).toMatchObject({
			outcome: "ok",
			pricesSeen: 1,
		});
		const [latestOk] = await database.db
			.select({ forDate: max(run.forDate) })
			.from(run)
			.where(and(eq(run.sourceId, sourceId), eq(run.outcome, "ok")));
		expect(latestOk?.forDate).toBe("2026-12-06");

		// A second ok rerun of the same day is kept beside the first.
		const again = await runSource({
			db: database.db,
			adapter: kzpMilk(100),
			forDate: "2026-12-06",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(again.outcome).toBe("ok");
		expect(again.id).toBe(rerun.id);
	});

	test("collect.records-run: an older running Run is marked failed with abandoned", async () => {
		const sourceId = await sourceIdBySlug(database.db, "lidl-gb");
		const [stale] = await database.db
			.insert(run)
			.values({ sourceId, coverage: "partial", forDate: "2026-11-30" })
			.returning();
		await runSource({
			db: database.db,
			adapter: fakeAdapter("lidl-gb", () => yieldAll([chainPrice("l-1", 89)])),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const [after] = await database.db
			.select()
			.from(run)
			.where(eq(run.id, stale?.id ?? ""));
		expect(after).toMatchObject({ outcome: "failed", stopReason: "abandoned" });
		expect(after?.finishedAt).toBeInstanceOf(Date);
	});

	test("collect.records-run: new Products queue types.assign for their Chain", async () => {
		const queued: string[][] = [];
		const run1 = await runSource({
			db: database.db,
			adapter: fakeAdapter("ms-plp", () =>
				yieldAll([chainPrice("ms-1", 200), chainPrice("ms-2", 210)]),
			),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
			onNewProducts: async (chainIds) => {
				queued.push(chainIds);
			},
		});
		expect(run1.productsNew).toBe(2);
		expect(queued).toEqual([[await chainIdBySlug(database.db, "GB", "ms")]]);
		const run2 = await runSource({
			db: database.db,
			adapter: fakeAdapter("ms-plp", () => yieldAll([chainPrice("ms-1", 200)])),
			forDate: "2026-12-02",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
			onNewProducts: async (chainIds) => {
				queued.push(chainIds);
			},
		});
		expect(run2.productsNew).toBe(0);
		expect(queued).toHaveLength(1);
	});

	test("collect.records-run: the end of the run publishes priceKeys.all and sourceKeys.all to null after its writes", async () => {
		events.length = 0;
		let runVisible = false;
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("ocado-cdp", () =>
				yieldAll([chainPrice("o-1", 150)]),
			),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		await waitFor(() => events.length > 0);
		const [row] = await database.db
			.select()
			.from(run)
			.where(eq(run.id, finished.id));
		runVisible = row?.outcome === "ok";
		expect(runVisible).toBe(true);
		expect(events[0]).toMatchObject({
			to: null,
			event: {
				type: "invalidate",
				keys: [priceKeys.all, sourceKeys.all],
				source: null,
			},
		});
	});

	test("writes go in transactions of at most 5,000 observations", async () => {
		expect(BATCH_SIZE).toBe(5_000);
		const many = Array.from({ length: 7 }, (_, i) =>
			chainPrice(`batch-${i}`, 100 + i),
		);
		const finished = await runSource({
			db: database.db,
			adapter: fakeAdapter("lidl-gb-leaflet", () => yieldAll(many)),
			forDate: "2026-12-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
			batchSize: 3,
		});
		expect(finished).toMatchObject({
			outcome: "ok",
			pricesSeen: 7,
			productsNew: 7,
		});
		const chainId = await chainIdBySlug(database.db, "GB", "lidl");
		const rows = await database.db
			.select()
			.from(product)
			.where(eq(product.chainId, chainId));
		expect(rows.filter((r) => r.code.startsWith("batch-"))).toHaveLength(7);
		const prices = await database.db
			.select()
			.from(price)
			.where(eq(price.runId, finished.id));
		expect(prices).toHaveLength(7);
	});

	test("collect.bg-government-file: a scheduled run of a Source with lagDays collects the day before", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: {
				...fakeAdapter("glovo-billa", () =>
					yieldAll([chainPrice("lag-1", 100)]),
				),
				lagDays: 1,
			},
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const yesterday = new Date(`${todayIn("Europe/Sofia")}T00:00:00Z`);
		yesterday.setUTCDate(yesterday.getUTCDate() - 1);
		expect(finished.forDate).toBe(yesterday.toISOString().slice(0, 10));
	});

	test("collect.bg-government-file: another Source with the same code keeps the first Source's name and size", async () => {
		const govRow = (amountMinor: number) =>
			chainPrice("shared-1", amountMinor, {
				name: "Прясно мляко 3% 1 л",
				chainKey: "204786976",
				storeKey: null,
			});
		await runSource({
			db: database.db,
			adapter: fakeAdapter("kzp-file", () => yieldAll([govRow(250)]), {
				coverage: "snapshot",
			}),
			forDate: "2026-11-01",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const online = await runSource({
			db: database.db,
			adapter: fakeAdapter("ebag", () =>
				yieldAll([
					{
						...chainPrice("shared-1", 260),
						product: {
							code: "shared-1",
							name: "Мляко прясно 3% Верея 2 л",
							ean: "3800000000001",
							raw: { code: "shared-1" },
						},
					},
				]),
			),
			forDate: "2026-11-02",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(online).toMatchObject({ outcome: "ok", productsNew: 0 });
		const chainId = await chainIdBySlug(database.db, "BG", "ebag");
		const rows = await database.db
			.select()
			.from(product)
			.where(and(eq(product.chainId, chainId), eq(product.code, "shared-1")));
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			name: "Прясно мляко 3% 1 л",
			sizeUnit: "ml",
			ean: "3800000000001",
			supersededBy: null,
		});
	});

	test("price.history-kept: a size types.assign wrote is not a size change, so the next run supersedes nothing", async () => {
		const brioche = () =>
			fakeAdapter("morrisons-ws", () =>
				yieldAll([
					chainPrice("brioche-1", 150, { name: "Brioche 8 Pack 280g" }),
				]),
			);
		const first = await runSource({
			db: database.db,
			adapter: brioche(),
			forDate: "2026-11-10",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(first.productsNew).toBe(1);
		const chainId = await chainIdBySlug(database.db, "GB", "morrisons");
		const mine = and(
			eq(product.chainId, chainId),
			eq(product.code, "brioche-1"),
		);
		// What types.assign writes: Claude reads 8 items of 35 g.
		await database.db
			.update(product)
			.set({
				sizeQuantity: 35,
				sizeUnit: "g",
				packCount: 8,
				typeSource: "claude",
				typeAssignedAt: new Date(),
			})
			.where(mine);
		const again = await runSource({
			db: database.db,
			adapter: brioche(),
			forDate: "2026-11-11",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(again.productsNew).toBe(0);
		const rows = await database.db.select().from(product).where(mine);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			supersededBy: null,
			sizeQuantity: 35,
			sizeUnit: "g",
			packCount: 8,
			typeSource: "claude",
		});
		expect(rows[0]?.typeAssignedAt).toBeInstanceOf(Date);
	});

	test("price.history-kept: after types.assign wrote a size, a new size from the Source still supersedes", async () => {
		const milk = (name: string) =>
			fakeAdapter("morrisons-ws", () =>
				yieldAll([chainPrice("milk-sz", 120, { name })]),
			);
		await runSource({
			db: database.db,
			adapter: milk("Whole Milk 1L"),
			forDate: "2026-11-10",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const chainId = await chainIdBySlug(database.db, "GB", "morrisons");
		const mine = and(eq(product.chainId, chainId), eq(product.code, "milk-sz"));
		await database.db
			.update(product)
			.set({
				sizeQuantity: 1000,
				sizeUnit: "ml",
				packCount: 1,
				typeAssignedAt: new Date(),
			})
			.where(mine);
		const changed = await runSource({
			db: database.db,
			adapter: milk("Whole Milk 900ml"),
			forDate: "2026-11-11",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		expect(changed.productsNew).toBe(1);
		const rows = await database.db.select().from(product).where(mine);
		expect(rows).toHaveLength(2);
		const current = rows.find((r) => r.supersededBy === null);
		expect(current).toMatchObject({ sizeQuantity: 900, sizeUnit: "ml" });
	});

	test("type.seeded-from-government-list: a fixed hint types a Product first seen without one, never a Shopper's", async () => {
		const [milk] = await database.db
			.select({ id: productType.id })
			.from(productType)
			.where(eq(productType.slug, "fresh-milk-3-1l"));
		const hint = { productTypeId: milk?.id ?? "", fixed: true };
		const chainId = await chainIdBySlug(database.db, "BG", "ebag");
		const seenOnline = (code: string) =>
			runSource({
				db: database.db,
				adapter: fakeAdapter("ebag", () =>
					yieldAll([chainPrice(code, 199, { name: "Мляко 3% 1 л" })]),
				),
				forDate: "2026-11-05",
				mode: fixtureMode(),
				routes: noRoutes,
				activeTypes: [],
			});
		await seenOnline("hint-1");
		await seenOnline("hint-2");
		await database.db
			.update(product)
			.set({ productTypeId: null, typeSource: "shopper" })
			.where(and(eq(product.chainId, chainId), eq(product.code, "hint-2")));
		await runSource({
			db: database.db,
			adapter: fakeAdapter(
				"kzp-file",
				() =>
					yieldAll(
						["hint-1", "hint-2"].map((code) =>
							chainPrice(code, 199, {
								name: "Мляко 3% 1 л",
								chainKey: "204786976",
								typeHint: hint,
							}),
						),
					),
				{ coverage: "snapshot" },
			),
			forDate: "2026-11-06",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const rows = await database.db
			.select()
			.from(product)
			.where(eq(product.chainId, chainId));
		const byCode = Object.fromEntries(rows.map((r) => [r.code, r]));
		expect(byCode["hint-1"]).toMatchObject({
			productTypeId: milk?.id,
			typeSource: "rule",
		});
		expect(byCode["hint-2"]).toMatchObject({
			productTypeId: null,
			typeSource: "shopper",
		});
	});

	test("product.photo: a new Product keeps the Source's photo address; one that is not https is no photo", async () => {
		const tesco = await chainIdBySlug(database.db, "GB", "tesco");
		await runSource({
			db: database.db,
			adapter: fakeAdapter("tesco-xapi", () =>
				yieldAll([
					chainPrice("photo-1", 120, {
						imageUrl: "https://cdn.tesco.test/photo-1.jpeg",
					}),
					chainPrice("photo-2", 130, {
						imageUrl: "http://cdn.tesco.test/photo-2.jpeg",
					}),
					chainPrice("photo-3", 140),
				]),
			),
			forDate: "2026-11-10",
			mode: fixtureMode(),
			routes: noRoutes,
			activeTypes: [],
		});
		const rows = await database.db
			.select({ code: product.code, imageUrl: product.imageUrl })
			.from(product)
			.where(eq(product.chainId, tesco));
		const byCode = Object.fromEntries(rows.map((r) => [r.code, r.imageUrl]));
		expect(byCode["photo-1"]).toBe("https://cdn.tesco.test/photo-1.jpeg");
		expect(byCode["photo-2"]).toBeNull();
		expect(byCode["photo-3"]).toBeNull();
	});

	test("product.photo: a later run with a new photo replaces it, and a run with none keeps the old one", async () => {
		const tesco = await chainIdBySlug(database.db, "GB", "tesco");
		const once = (forDate: string, imageUrl?: string) =>
			runSource({
				db: database.db,
				adapter: fakeAdapter("tesco-xapi", () =>
					yieldAll([
						chainPrice(
							"photo-later",
							120,
							imageUrl !== undefined ? { imageUrl } : {},
						),
					]),
				),
				forDate,
				mode: fixtureMode(),
				routes: noRoutes,
				activeTypes: [],
			});
		const stored = async () => {
			const [row] = await database.db
				.select({ imageUrl: product.imageUrl })
				.from(product)
				.where(
					and(eq(product.chainId, tesco), eq(product.code, "photo-later")),
				);
			return row?.imageUrl;
		};
		await once("2026-11-11");
		expect(await stored()).toBeNull();
		await once("2026-11-12", "https://cdn.tesco.test/old.jpeg");
		expect(await stored()).toBe("https://cdn.tesco.test/old.jpeg");
		await once("2026-11-13", "https://cdn.tesco.test/new.jpeg");
		expect(await stored()).toBe("https://cdn.tesco.test/new.jpeg");
		await once("2026-11-14");
		expect(await stored()).toBe("https://cdn.tesco.test/new.jpeg");
		await once("2026-11-15", "ftp://cdn.tesco.test/bad.jpeg");
		expect(await stored()).toBe("https://cdn.tesco.test/new.jpeg");
	});

	test("product.photo: another Source with the same code fills a missing photo and replaces only its own; the origin Source replaces any", async () => {
		const chainId = await chainIdBySlug(database.db, "BG", "ebag");
		const seen = (slug: string, code: string, imageUrl?: string) =>
			runSource({
				db: database.db,
				adapter: fakeAdapter(
					slug,
					() =>
						yieldAll([
							chainPrice(code, 250, {
								name: "Прясно мляко 3% 1 л",
								...(slug === "kzp-file" ? { chainKey: "204786976" } : {}),
								...(imageUrl !== undefined ? { imageUrl } : {}),
							}),
						]),
					slug === "kzp-file" ? { coverage: "snapshot" } : {},
				),
				forDate: "2026-11-20",
				mode: fixtureMode(),
				routes: noRoutes,
				activeTypes: [],
			});
		const stored = async (code: string) => {
			const [row] = await database.db
				.select({ imageUrl: product.imageUrl })
				.from(product)
				.where(and(eq(product.chainId, chainId), eq(product.code, code)));
			return row?.imageUrl;
		};
		// The gov file first sees it, with no photo; eBag fills it.
		await seen("kzp-file", "photo-shared");
		await seen("ebag", "photo-shared", "https://ebag.test/first.jpg");
		expect(await stored("photo-shared")).toBe("https://ebag.test/first.jpg");
		// eBag set it, so eBag's new address replaces it.
		await seen("ebag", "photo-shared", "https://ebag.test/second.jpg");
		expect(await stored("photo-shared")).toBe("https://ebag.test/second.jpg");
		// The origin Source replaces any photo, and then eBag no longer can.
		await seen("kzp-file", "photo-shared", "https://gov.test/shared.jpg");
		expect(await stored("photo-shared")).toBe("https://gov.test/shared.jpg");
		await seen("ebag", "photo-shared", "https://ebag.test/third.jpg");
		expect(await stored("photo-shared")).toBe("https://gov.test/shared.jpg");
		// eBag first saw this one; the gov file never replaces its photo.
		await seen("ebag", "photo-own", "https://ebag.test/own-1.jpg");
		await seen("kzp-file", "photo-own", "https://gov.test/other.jpg");
		expect(await stored("photo-own")).toBe("https://ebag.test/own-1.jpg");
	});
});
