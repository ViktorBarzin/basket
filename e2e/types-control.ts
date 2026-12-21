/**
 * Shared by the e2e stacks (Bun): seed the throwaway database as the migrate
 * entrypoint does, and write a Product type behind the app's back, with or
 * without the realtime event a collection run sends.
 */
import type { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "../src/app.config";
import * as schema from "../src/server/db/schema.server";
import { seedDatabase } from "../src/server/db/seed.server";

export async function seed(client: SQL): Promise<void> {
	await seedDatabase(drizzle({ client, schema }));
}

/**
 * Inserts a UK staple type named `name`. With `notify`, publishes
 * `typeKeys.all` to every open stream (topic null), as a worker's write does;
 * without it only a resync or a refetch can show the type.
 */
export async function writeType(
	client: SQL,
	name: string,
	notify: boolean,
): Promise<void> {
	const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
	await client`
		insert into product_type (slug, name_en, name_bg, unit, band_min, band_max, uk_staple, origin)
		values (${slug}, ${name}, ${name}, 'piece', 1, 1, true, 'seed')`;
	if (notify)
		await client`select pg_notify(${app.realtimeChannel}, ${JSON.stringify({
			to: null,
			event: { type: "invalidate", keys: [["types"]], source: null },
		})})`;
}
