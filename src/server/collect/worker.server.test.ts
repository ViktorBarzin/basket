/**
 * The worker on pg-boss over the Bun SQL adapter (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import { source } from "../db/schema.server";
import { INDEX_REFRESH } from "../explore/refresh.server";
import { KZP_BACKFILL } from "../sources/kzp-file/backfill.server";
import { adapters } from "../sources/registry.server";
import { COLLECT_EXPIRE_SECONDS, ensureQueue } from "./queues.server";
import {
	bossOptions,
	desiredSchedules,
	drizzlePoolMax,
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
		expect((await boss.getQueue(KZP_BACKFILL))?.expireInSeconds).toBe(
			COLLECT_EXPIRE_SECONDS,
		);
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
});
