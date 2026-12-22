/**
 * Explore data for the explore e2e specs, written straight into the stack's
 * database (Bun): the fixture day of src/test/explore-data.ts, whose answers
 * to the 10 set questions are known, and a Loyalty card for one Shopper.
 * The grid reads `type_best` live while no refresh has run, so no worker is
 * needed here.
 */
import type { SQL } from "bun";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { todayIn } from "../src/lib/dates";
import * as schema from "../src/server/db/schema.server";
import {
	buildExploreFixture,
	type ExploreFixture,
} from "../src/test/explore-data";

let seeded: ExploreFixture | null = null;

/** Writes the fixture day once per stack; later calls return the same ids. */
export async function seedExplore(client: SQL): Promise<ExploreFixture> {
	if (seeded) return seeded;
	const db = drizzle({ client, schema });
	// The fixture writes today's ok gov-file Run; prices-control may have
	// written the same one already (one snapshot Run per Source and day).
	await db.execute(sql`
		delete from run r using source s
		where s.id = r.source_id and s.slug = 'kzp-file'
			and r.coverage = 'snapshot' and r.for_date = ${todayIn("Europe/Sofia")}::date`);
	seeded = await buildExploreFixture(db);
	return seeded;
}

/**
 * Gives the Shopper `sub` the Loyalty card of `chain` (a Chain key). 003
 * owns `loyalty_card`; until its migration lands, the table is made here
 * with the columns 003's data model names, as the index tests do.
 */
export async function holdCard(
	client: SQL,
	sub: string,
	chainKey: string,
): Promise<void> {
	const db = drizzle({ client, schema });
	await db.execute(sql`
		create table if not exists loyalty_card (
			owner_sub text not null,
			chain_id uuid not null references chain(id),
			primary key (owner_sub, chain_id)
		)`);
	await db.execute(sql`
		insert into loyalty_card (owner_sub, chain_id)
		select ${sub}, c.id from chain c
		where lower(c.country_code) || '-' || c.slug = ${chainKey}
		on conflict do nothing`);
}
