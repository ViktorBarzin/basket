/**
 * Migrate entrypoint, bundled with `bun build --target bun` into
 * .output/entrypoints/migrate.js and run as the Deployment's init container:
 *
 *   bun .output/entrypoints/migrate.js
 *
 * Applies drizzle/, then the seed (Countries, Chains, Sources, Product types
 * from data/, the watched settlement), which is idempotent.
 *
 * Env: DATABASE_URL, DATABASE_PASSWORD_FILE, MIGRATIONS_DIR (default ./drizzle).
 */
import { getLogger, setLogService } from "@viktorbarzin/log";
import { createSqlClient, runMigrateCli } from "@viktorbarzin/pg";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import * as schema from "#/server/db/schema.server";
import { seedDatabase } from "#/server/db/seed.server";
import { pgSettings, serviceInfo } from "#/server/env.server";

setLogService(serviceInfo());

const code = await runMigrateCli({ lockKey: app.migrationLockKey });
if (code === 0) {
	const client = createSqlClient(pgSettings(), { max: 1 });
	try {
		await seedDatabase(drizzle({ client, schema }));
		getLogger(`${app.slug}.migrate`).info("seed applied");
	} catch (err) {
		getLogger(`${app.slug}.migrate`).exception("seed failed", err);
		process.exitCode = 1;
	} finally {
		await client.close();
	}
}
process.exitCode = process.exitCode || code;
