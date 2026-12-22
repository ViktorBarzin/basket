/**
 * Queueing pg-boss jobs from the web server (the worker works them). A
 * send-only pg-boss on the app's own pool through `fromBunSql`, so it opens
 * no connection of its own and keeps the 5-per-pod budget. It does not
 * supervise, schedule, migrate or register: the worker owns all of that and
 * creates the queues at start.
 */
import { getLogger } from "@viktorbarzin/log";
import { fromBunSql, PgBoss } from "pg-boss";

import { pool } from "./db.server";
import type { JobQueue } from "./sources/kzp-file/watch.server";

const log = getLogger("basket.jobs");

let started: Promise<PgBoss> | null = null;

function sender(): Promise<PgBoss> {
	started ??= (async () => {
		const boss = new PgBoss({
			db: fromBunSql(pool.getClient()),
			schema: "pgboss",
			supervise: false,
			schedule: false,
			migrate: false,
			registerInstance: false,
		});
		boss.on("error", (err) => log.exception("pg-boss sender error", err));
		await boss.start();
		return boss;
	})().catch((err: unknown) => {
		started = null;
		throw err;
	});
	return started;
}

/** The web server's job queue. */
export const webJobs: JobQueue = {
	async send(name, data, options) {
		const boss = await sender();
		return boss.send(name, data, options ?? {});
	},
};
