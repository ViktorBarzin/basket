/**
 * Watching a new settlement and its backfill from the archived ZIPs, on a
 * real Postgres (TEST_DATABASE_URL) with an in-memory Bucket.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

import { memoryArchive } from "#/server/collect/archive.server";
import { runSource } from "#/server/collect/run.server";
import {
	price,
	product,
	source,
	store,
	watchedSettlement,
} from "#/server/db/schema.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { backfillSettlement, KZP_BACKFILL } from "./backfill.server";
import { createKzpFileAdapter } from "./index.server";
import { dbLedger } from "./ledger.server";
import { archiveKey } from "./parse.server";
import { watchSettlement } from "./watch.server";

const fixtures = join(import.meta.dir, "fixtures");
const PLOVDIV = "56784";
const PLOVDIV_KAUFLAND =
	"Кауфланд Пловдив-Тракия,Освобо -  rp.Пловдив,бул. Освобождение 47";

/** The sample with Plovdiv's Kaufland milk at `amount` and Sofia's unchanged. */
async function dayZip(amount: string): Promise<Uint8Array> {
	const files = unzipSync(
		new Uint8Array(await readFile(join(fixtures, "2026-12-20-sample.zip"))),
	);
	const out: Record<string, Uint8Array> = {};
	for (const [name, body] of Object.entries(files)) {
		const text = strFromU8(body)
			.split("\n")
			.map((line) =>
				line.startsWith(PLOVDIV) && line.includes(",00400228,")
					? line.replace(",1.73,", `,${amount},`)
					: line,
			)
			.join("\n");
		out[name] = strToU8(text);
	}
	return zipSync(out);
}

describe.skipIf(!testAdminUrl)("kzp.backfill", () => {
	let database: SeededDatabase;
	const archive = memoryArchive();
	const sent: { name: string; data: object }[] = [];
	const queue = {
		async send(name: string, data: object) {
			sent.push({ name, data });
			return "job-id";
		},
	};

	async function plovdivMilk() {
		return database.db
			.select({
				amount: price.amountMinor,
				seenFrom: price.seenFrom,
				seenTo: price.seenTo,
			})
			.from(price)
			.innerJoin(store, eq(store.id, price.storeId))
			.innerJoin(product, eq(product.id, price.productId))
			.where(
				and(
					eq(store.externalKey, PLOVDIV_KAUFLAND),
					eq(product.code, "00400228"),
				),
			)
			.orderBy(asc(price.seenFrom));
	}

	beforeAll(async () => {
		database = await seededTestDatabase("kzp_backfill");
		const ledger = dbLedger(database.db);
		// Two archived days; the daily run loaded the second for Sofia only,
		// from the archive (the /opendata page answers 404 here).
		for (const [date, amount] of [
			["2026-12-19", "1.70"],
			["2026-12-20", "1.73"],
		] as const) {
			const body = await dayZip(amount);
			const archived = await archive.put(archiveKey(date), body);
			await ledger.recordArchived({
				fileDate: date,
				archiveKey: archived.key,
				bytes: archived.bytes,
				sha256: archived.sha256,
			});
		}
		const finished = await runSource({
			db: database.db,
			adapter: createKzpFileAdapter({ ledger: () => ledger }),
			forDate: "2026-12-20",
			mode: { kind: "fixtures", dir: fixtures, forcedStatus: 404 },
			routes: noRoutes,
			archive,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
	});

	afterAll(async () => {
		await database?.drop();
	});

	test("collect.bg-government-file: watching a new settlement queues kzp.backfill once", async () => {
		expect(await watchSettlement(database.db, queue, PLOVDIV)).toBe(true);
		expect(await watchSettlement(database.db, queue, PLOVDIV)).toBe(false);
		expect(await watchSettlement(database.db, queue, "68134")).toBe(false);
		expect(sent).toEqual([
			{ name: KZP_BACKFILL, data: { settlementCode: PLOVDIV } },
		]);
		const rows = await database.db
			.select()
			.from(watchedSettlement)
			.where(eq(watchedSettlement.settlementCode, PLOVDIV));
		expect(rows).toHaveLength(1);
		expect(await plovdivMilk()).toEqual([]);
	});

	test("collect.bg-government-file: kzp.backfill reads the archived ZIPs oldest first and writes that settlement's Prices only", async () => {
		const [kzp] = await database.db
			.select({ id: source.id })
			.from(source)
			.where(eq(source.slug, "kzp-file"));
		const before = await database.db
			.select({ id: price.id })
			.from(price)
			.where(eq(price.sourceId, kzp?.id ?? ""));

		const result = await backfillSettlement({
			db: database.db,
			archive,
			settlementCode: PLOVDIV,
		});
		expect(result.files).toEqual(["2026-12-19", "2026-12-20"]);

		expect(await plovdivMilk()).toEqual([
			{ amount: 170, seenFrom: "2026-12-19", seenTo: "2026-12-19" },
			{ amount: 173, seenFrom: "2026-12-20", seenTo: null },
		]);

		// Other unwatched settlements still have no Prices.
		const others = await database.db
			.select({ id: price.id })
			.from(price)
			.innerJoin(store, eq(store.id, price.storeId))
			.where(inArray(store.settlementCode, ["55155", "63427", "05815"]));
		expect(others).toHaveLength(0);

		// Sofia's rows are untouched.
		const after = await database.db
			.select({ id: price.id })
			.from(price)
			.innerJoin(store, eq(store.id, price.storeId))
			.where(
				and(
					eq(price.sourceId, kzp?.id ?? ""),
					eq(store.settlementCode, "68134"),
				),
			);
		expect(after.length).toBe(before.length);
	});

	test("collect.bg-government-file: a second backfill of the same settlement gives the same rows", async () => {
		const first = await plovdivMilk();
		await backfillSettlement({
			db: database.db,
			archive,
			settlementCode: PLOVDIV,
		});
		expect(await plovdivMilk()).toEqual(first);
		const open = await database.db
			.select({ id: price.id })
			.from(price)
			.innerJoin(store, eq(store.id, price.storeId))
			.where(and(eq(store.settlementCode, PLOVDIV), isNull(price.seenTo)));
		expect(open.length).toBeGreaterThan(0);
	});
});
