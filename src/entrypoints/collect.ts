/**
 * Collect entrypoint: one Source run by hand (src/server/collect/cli.server.ts
 * lists the flags). Bundled into .output/entrypoints/collect.js:
 *
 *   bun .output/entrypoints/collect.js --source asda-algolia --fixtures
 *
 * Env: DATABASE_URL, DATABASE_PASSWORD_FILE, and for live runs
 * FETCH_SIDECAR_URL, CHROME_CDP_URL, LONDON_PROXY_URL and the S3_* Bucket.
 * New Products wait for the worker's `types.assign` sweep.
 */
import { setLogService } from "@viktorbarzin/log";
import { createSqlClient } from "@viktorbarzin/pg";
import { drizzle } from "drizzle-orm/bun-sql";

import { parseCliArgs, runCli, UsageError } from "#/server/collect/cli.server";
import * as schema from "#/server/db/schema.server";
import { collectRoutes, pgSettings, serviceInfo } from "#/server/env.server";

setLogService(serviceInfo());

let client: ReturnType<typeof createSqlClient> | null = null;
try {
	const opts = parseCliArgs(Bun.argv.slice(2));
	client = createSqlClient(pgSettings(), { max: 2 });
	const { exitCode } = await runCli(opts, {
		db: drizzle({ client, schema }),
		routes: collectRoutes(),
	});
	process.exitCode = exitCode;
} catch (err) {
	if (err instanceof UsageError) {
		console.error(`collect: ${err.message}`);
		process.exitCode = 2;
	} else throw err;
} finally {
	await client?.close();
}
