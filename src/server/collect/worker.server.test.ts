/**
 * The worker on pg-boss over the Bun SQL adapter (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";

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
import { run, source } from "../db/schema.server";
import { INDEX_REFRESH } from "../explore/refresh.server";
import {
	BACKFILL_RETRY,
	KZP_BACKFILL,
} from "../sources/kzp-file/backfill.server";
import { adapters } from "../sources/registry.server";
import { COLLECT_EXPIRE_SECONDS, ensureQueue } from "./queues.server";
import {
	bossOptions,
	collectQueue,
	desiredSchedules,
	drizzlePoolMax,
	runCollectJob,
	startJobs,
	TYPES_ASSIGN,
} from "./worker.server";

let database: SeededDatabase;
let boss: PgBoss;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("worker_test");
	boss = new PgBoss(bossOptions({ url: database.url, passwordFile: null }));
	await boss.start();
});
afterAll(async () => {
	if (!testAdminUrl) return;
	await boss.stop({ graceful: false });
	await database.drop();
});

describe.skipIf(!testAdminUrl)("worker", () => {
	test("pg-boss reads the password file when the database URL has no password, as in the cluster", async () => {
		const url = new URL(database.url);
		const password = decodeURIComponent(url.password);
		url.password = "";
		const file = join(tmpdir(), `basket-pw-${process.pid}`);
		await writeFile(file, `${password}\n`, { mode: 0o600 });
		const filed = new PgBoss(
			bossOptions({ url: url.toString(), passwordFile: file }),
		);
		try {
			await filed.start();
			expect(await filed.getQueues()).toBeArray();
		} finally {
			await filed.stop({ graceful: false });
			await rm(file, { force: true });
		}
	});

	test("the worker holds JOB_POOL_MAX connections: one for pg-boss, the rest for Drizzle", () => {
		expect(
			bossOptions({ url: "postgres://x@h/db", passwordFile: null }).max,
		).toBe(1);
		expect(drizzlePoolMax(3)).toBe(2);
		expect(drizzlePoolMax(1)).toBe(1);
	});

	test("pg-boss starts, schedules types.assign and serves kzp.backfill", async () => {
		const scheduled = await startJobs({
			boss,
			db: database.db,
			routes: noRoutes,
		});
		const schedules = await boss.getSchedules();
		expect(schedules.map((s) => s.name)).toContain(TYPES_ASSIGN);
		expect(scheduled.every((s) => s.queue.startsWith("collect."))).toBe(true);
		const id = await boss.send(
			TYPES_ASSIGN,
			{ chainId: "00000000-0000-4000-8000-000000000000" },
			{ singletonKey: "x" },
		);
		expect(typeof id).toBe("string");
		expect((await boss.getQueue(KZP_BACKFILL))?.name).toBe(KZP_BACKFILL);
	});

	test("collect.one-attempt-per-run: long jobs get room past pg-boss's 15-minute default, also on a queue made before", async () => {
		expect((await boss.getQueue(TYPES_ASSIGN))?.expireInSeconds).toBe(3600);
		expect(await boss.getQueue(KZP_BACKFILL)).toMatchObject({
			expireInSeconds: COLLECT_EXPIRE_SECONDS,
			...BACKFILL_RETRY,
		});
		await boss.createQueue("collect.old-queue", {
			policy: "stately",
			retryLimit: 0,
		});
		expect((await boss.getQueue("collect.old-queue"))?.expireInSeconds).toBe(
			900,
		);
		await ensureQueue(boss, "collect.old-queue", {
			policy: "stately",
			retryLimit: 0,
			expireInSeconds: COLLECT_EXPIRE_SECONDS,
		});
		expect(await boss.getQueue("collect.old-queue")).toMatchObject({
			policy: "stately",
			retryLimit: 0,
			expireInSeconds: COLLECT_EXPIRE_SECONDS,
		});
	});

	test("index.refresh: the worker serves the queue and schedules 00:30 in each Country", async () => {
		expect((await boss.getQueue(INDEX_REFRESH))?.name).toBe(INDEX_REFRESH);
		const index = (await boss.getSchedules()).filter(
			(s) => s.name === INDEX_REFRESH,
		);
		expect(index.map((s) => [s.key, s.cron, s.timezone]).sort()).toEqual([
			["BG", "30 0 * * *", "Europe/Sofia"],
			["GB", "30 0 * * *", "Europe/London"],
		]);
	});

	test("only enabled Sources with an adapter, a route and a schedule are scheduled", async () => {
		const desired = await desiredSchedules(database.db);
		const slugs = new Set(adapters.map((a) => `collect.${a.slug}`));
		for (const d of desired) {
			expect(slugs.has(d.queue)).toBe(true);
			expect(d.cron.length).toBeGreaterThan(0);
		}
		expect(desired.find((d) => d.queue === "collect.co-op")).toBeUndefined();
		expect(
			desired.find((d) => d.queue === "collect.receipts-gb"),
		).toBeUndefined();
		await database.db
			.update(source)
			.set({ enabled: false })
			.where(eq(source.slug, "asda-algolia"));
		expect(
			(await desiredSchedules(database.db)).find(
				(d) => d.queue === "collect.asda-algolia",
			),
		).toBeUndefined();
	});

	test("collect.one-attempt-per-run: a Source turned off after the worker started sends no request and loses its schedule", async () => {
		const slug = "iceland-algolia";
		const queue = collectQueue(slug);
		await ensureQueue(boss, queue, { policy: "stately", retryLimit: 0 });
		await boss.schedule(queue, "0 6 * * *", {}, { tz: "Europe/London" });
		await database.db
			.update(source)
			.set({ enabled: false })
			.where(eq(source.slug, slug));
		let requests = 0;
		const adapter = fakeAdapter(slug, async function* (ctx) {
			requests += 1;
			await ctx.http.request({ url: "https://iceland.test/search" });
			yield* yieldAll([chainPrice("i-1", 100)]);
		});

		const result = await runCollectJob(
			{ boss, db: database.db, routes: noRoutes },
			{ queue, cron: "0 6 * * *", tz: "Europe/London", country: "GB" },
			adapter,
			{},
		);
		expect(result).toEqual({ skipped: "inactive" });
		expect(requests).toBe(0);
		const sourceId = (
			await database.db
				.select({ id: source.id })
				.from(source)
				.where(eq(source.slug, slug))
		)[0]?.id;
		expect(
			await database.db
				.select()
				.from(run)
				.where(eq(run.sourceId, sourceId ?? "")),
		).toEqual([]);
		expect((await boss.getSchedules()).map((s) => s.name)).not.toContain(queue);
	});

	test("collect.one-attempt-per-run: a Source retired since the worker started sends no request", async () => {
		const slug = "ms-plp";
		await database.db
			.update(source)
			.set({ retiredOn: "2026-01-01" })
			.where(eq(source.slug, slug));
		let requests = 0;
		const result = await runCollectJob(
			{ boss, db: database.db, routes: noRoutes },
			{
				queue: collectQueue(slug),
				cron: "0 6 * * *",
				tz: "Europe/London",
				country: "GB",
			},
			fakeAdapter(slug, async function* () {
				requests += 1;
				yield* yieldAll([]);
			}),
			{},
		);
		expect(result).toEqual({ skipped: "inactive" });
		expect(requests).toBe(0);
	});
});
