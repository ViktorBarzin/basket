/**
 * Worker entrypoint, bundled into .output/entrypoints/worker.js and run as the
 * `basket-worker` Deployment (research R1):
 *
 *   bun .output/entrypoints/worker.js
 *
 * The worker holds JOB_POOL_MAX connections (default 3, research R2): one
 * for pg-boss, the rest for Drizzle. SIGTERM stops taking jobs, lets running ones finish, then
 * closes the pool.
 *
 * Env: DATABASE_URL, DATABASE_PASSWORD_FILE, JOB_POOL_MAX, CLAUDE_AGENT_URL,
 * CLAUDE_AGENT_TOKEN(_FILE), FETCH_SIDECAR_URL, CHROME_CDP_URL,
 * LONDON_PROXY_URL, the S3_* Bucket.
 */
import {
	getLogger,
	installJsonConsole,
	setLogService,
} from "@viktorbarzin/log";
import { createSqlClient } from "@viktorbarzin/pg";
import { drizzle } from "drizzle-orm/bun-sql";
import { PgBoss } from "pg-boss";

import { app } from "#/app.config";
import { assertBunVersion } from "#/lib/bun-version";
import {
	bossOptions,
	drizzlePoolMax,
	startJobs,
} from "#/server/collect/worker.server";
import * as schema from "#/server/db/schema.server";
import {
	collectRoutes,
	jobPoolMax,
	pgSettings,
	serviceInfo,
} from "#/server/env.server";

assertBunVersion(Bun.version);
setLogService(serviceInfo());
installJsonConsole();
const log = getLogger(`${app.slug}.worker`);

const client = createSqlClient(pgSettings(), {
	max: drizzlePoolMax(jobPoolMax()),
});
const db = drizzle({ client, schema });
const boss = new PgBoss(bossOptions(pgSettings()));
boss.on("error", (err) => log.exception("pg-boss error", err));

await boss.start();
await startJobs({ boss, db, routes: collectRoutes() });

let stopping = false;
async function stop(signal: string) {
	if (stopping) return;
	stopping = true;
	log.info("worker stopping", { signal });
	await boss.stop({ graceful: true, timeout: 60_000 });
	await client.close();
	process.exit(0);
}
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("SIGINT", () => void stop("SIGINT"));
