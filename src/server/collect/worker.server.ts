/**
 * The worker's jobs on pg-boss (research R1, R2): one queue `collect.<slug>`
 * per enabled Source with an adapter and a route, scheduled from
 * `source.schedule` in its Country's time zone and run one at a time per
 * Source; and `types.assign`, two at a time across Chains, retried once
 * after 10 minutes, plus a sweep every 30 minutes for Products that no run
 * queued (runs by hand with `bun run collect`); and `kzp.backfill`, one
 * settlement at a time; and `receipt.read` and `receipt.match` for
 * submitted Receipts (002).
 */
import { getLogger } from "@viktorbarzin/log";
import { type PgSettings, readPasswordFile } from "@viktorbarzin/pg";
import { eq } from "drizzle-orm";
import type { ConstructorOptions, PgBoss } from "pg-boss";
import { z } from "zod";

import { todayIn } from "#/lib/dates";
import { createClaudeClient } from "../claude/client.server";
import { country, type Run, source } from "../db/schema.server";
import type { Db } from "../db.server";
import type { CollectRoutes } from "../env.server";
import { queueIndexRefresh, startIndexJobs } from "../explore/refresh.server";
import { startReceiptJobs } from "../receipts/worker.server";
import { startKzpBackfill } from "../sources/kzp-file/backfill.server";
import { adapterFor } from "../sources/registry.server";
import type { SourceAdapter } from "../sources/types.server";
import { assignChains, chainsWaiting } from "../types/assign.server";
import {
	ASSIGN_EXPIRE_SECONDS,
	COLLECT_EXPIRE_SECONDS,
	ensureQueue,
} from "./queues.server";
import { runSource } from "./run.server";
import { isActive } from "./status.server";

const log = getLogger("basket.worker");

export const TYPES_ASSIGN = "types.assign";
export const collectQueue = (slug: string) => `collect.${slug}`;

const collectData = z.object({ forDate: z.string().optional() }).default({});
const assignData = z
	.object({ chainId: z.string().uuid().optional() })
	.default({});

/**
 * pg-boss's own connection settings: one `pg` connection, beside the
 * worker's Drizzle pool of JOB_POOL_MAX - 1, so the worker holds
 * JOB_POOL_MAX in all (research R2). The password file is re-read on every
 * connect, as the app pool does.
 */
export function bossOptions(settings: PgSettings): ConstructorOptions {
	return {
		...connectionFields(settings),
		max: 1,
		schema: "pgboss",
		application_name: "basket-worker",
	};
}

/**
 * pg lets a connectionString override every field, and a URL with no
 * password sets the password to undefined, so the password function
 * would never run. With a password file, pass the URL's parts instead.
 */
function connectionFields(settings: PgSettings): ConstructorOptions {
	const { passwordFile } = settings;
	if (!passwordFile) return { connectionString: settings.url };
	const url = new URL(settings.url);
	return {
		host: url.hostname,
		port: url.port ? Number(url.port) : 5432,
		user: decodeURIComponent(url.username),
		database: decodeURIComponent(url.pathname.slice(1)),
		password: () => readPasswordFile(passwordFile),
	};
}

/** The worker's Drizzle pool: what JOB_POOL_MAX leaves after pg-boss's one connection. */
export function drizzlePoolMax(jobPoolMax: number): number {
	return Math.max(1, jobPoolMax - 1);
}

export interface WorkerDeps {
	boss: PgBoss;
	db: Db;
	routes: CollectRoutes;
}

export interface Scheduled {
	queue: string;
	cron: string;
	tz: string;
	country: string;
}

/** The collect schedules the worker keeps: enabled Sources with an adapter, a route and a schedule. */
export async function desiredSchedules(
	db: Db,
	now = new Date(),
): Promise<Scheduled[]> {
	const rows = await db
		.select({ source, timeZone: country.timeZone })
		.from(source)
		.innerJoin(country, eq(country.code, source.countryCode));
	return rows
		.filter(
			(r) =>
				r.source.schedule !== null &&
				adapterFor(r.source.slug) !== null &&
				isActive(r.source, todayIn(r.timeZone, now)),
		)
		.map((r) => ({
			queue: collectQueue(r.source.slug),
			cron: r.source.schedule ?? "",
			tz: r.timeZone,
			country: r.source.countryCode,
		}));
}

export async function queueTypesAssign(
	boss: PgBoss,
	chainIds: string[],
): Promise<void> {
	for (const chainId of chainIds)
		await boss.send(TYPES_ASSIGN, { chainId }, { singletonKey: chainId });
}

export type CollectJobResult =
	| { runId: string; outcome: Run["outcome"] }
	| { skipped: "inactive" };

/**
 * One `collect.<slug>` job. The Source row is read again first: a Source
 * turned off or retired since the worker started sends no request, and its
 * schedule is removed, so a Chain that blocked us is not asked again.
 */
export async function runCollectJob(
	{ boss, db, routes }: WorkerDeps,
	d: Scheduled,
	adapter: SourceAdapter,
	data: { forDate?: string | undefined },
	signal?: AbortSignal,
): Promise<CollectJobResult> {
	const [row] = await db
		.select({ source, timeZone: country.timeZone })
		.from(source)
		.innerJoin(country, eq(country.code, source.countryCode))
		.where(eq(source.slug, adapter.slug));
	if (!row || !isActive(row.source, todayIn(row.timeZone))) {
		await boss.unschedule(d.queue);
		log.info("source not active: run skipped, schedule removed", {
			source: adapter.slug,
		});
		return { skipped: "inactive" };
	}
	const finished = await runSource({
		db,
		adapter,
		...(data.forDate ? { forDate: data.forDate } : {}),
		mode: { kind: "live" },
		routes,
		...(signal ? { signal } : {}),
		onNewProducts: (chainIds) => queueTypesAssign(boss, chainIds),
	});
	if (finished.outcome === "ok" && (d.country === "GB" || d.country === "BG"))
		// Today only: type_best reads open Prices, so a past day would be wrong.
		await queueIndexRefresh(boss, d.country, todayIn(d.tz));
	log.info("source run finished", {
		source: adapter.slug,
		outcome: finished.outcome,
		prices_seen: finished.pricesSeen,
		stop_reason: finished.stopReason ?? "",
	});
	return { runId: finished.id, outcome: finished.outcome };
}

/** Creates the queues, sets the schedules and starts the workers. */
export async function startJobs({
	boss,
	db,
	routes,
}: WorkerDeps): Promise<Scheduled[]> {
	await ensureQueue(boss, TYPES_ASSIGN, {
		policy: "stately",
		retryLimit: 1,
		retryDelay: 600,
		expireInSeconds: ASSIGN_EXPIRE_SECONDS,
	});
	await boss.schedule(TYPES_ASSIGN, "*/30 * * * *", {}, { tz: "UTC" });
	const claude = createClaudeClient();
	await boss.work(TYPES_ASSIGN, { localConcurrency: 2 }, async ([job]) => {
		const data = assignData.parse(job?.data);
		const chainIds = data.chainId ? [data.chainId] : await chainsWaiting(db);
		await assignChains(db, claude, chainIds, job?.signal);
	});

	// kzp.backfill: a newly watched settlement's Prices from the archived gov files.
	await startKzpBackfill({ boss, db });

	// index.refresh: the Price index grid, after each ok Run and at 00:30.
	await startIndexJobs({ boss, db });

	// receipt.read and receipt.match: Receipts the Shopper submitted (002).
	await startReceiptJobs({ boss, db, claude });

	const desired = await desiredSchedules(db);
	const wanted = new Set(desired.map((d) => d.queue));
	for (const old of await boss.getSchedules())
		if (old.name.startsWith("collect.") && !wanted.has(old.name)) {
			await boss.unschedule(old.name);
			log.info("schedule removed", { queue: old.name });
		}
	for (const d of desired) {
		const slug = d.queue.slice("collect.".length);
		const adapter = adapterFor(slug);
		if (!adapter) continue;
		await ensureQueue(boss, d.queue, {
			policy: "stately",
			retryLimit: 0,
			expireInSeconds: COLLECT_EXPIRE_SECONDS,
		});
		await boss.schedule(d.queue, d.cron, {}, { tz: d.tz });
		await boss.work(d.queue, { localConcurrency: 1 }, async ([job]) =>
			runCollectJob(
				{ boss, db, routes },
				d,
				adapter,
				collectData.parse(job?.data),
				job?.signal,
			),
		);
	}
	log.info("worker started", { schedules: desired.length });
	return desired;
}
