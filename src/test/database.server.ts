/**
 * A throwaway database for tests: the app's migrations, then the seed, as the
 * migrate entrypoint does. Needs TEST_DATABASE_URL (an admin URL).
 */
import { resolve } from "node:path";
import {
	type MigratedTestDatabase,
	migratedTestDatabase,
} from "@viktorbarzin/pg/testing";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import * as schema from "#/server/db/schema.server";
import { seedDatabase } from "#/server/db/seed.server";
import type { Db } from "#/server/db.server";

export const testAdminUrl = process.env.TEST_DATABASE_URL;

export interface SeededDatabase extends MigratedTestDatabase {
	db: Db;
}

export async function seededTestDatabase(
	prefix: string,
	options: { seed?: boolean } = {},
): Promise<SeededDatabase> {
	if (!testAdminUrl) throw new Error("TEST_DATABASE_URL is not set");
	const database = await migratedTestDatabase({
		adminUrl: testAdminUrl,
		migrationsFolder: resolve(import.meta.dir, "../../drizzle"),
		lockKey: app.migrationLockKey,
		prefix,
	});
	const db = drizzle({ client: database.client, schema });
	if (options.seed !== false) await seedDatabase(db);
	return { ...database, db };
}
