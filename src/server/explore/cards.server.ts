/**
 * The Loyalty cards a Shopper holds, as Chain keys (index.cards-toggle).
 * The `loyalty_card` table belongs to 003 (specs/003-split/data-model.md:
 * `owner_sub`, `chain_id`); until its migration has run, no Shopper holds a
 * card, and the index uses prices anyone pays.
 */
import { sql } from "drizzle-orm";

import type { Db, Tx } from "../db.server";

export async function cardsHeldBy(
	db: Db | Tx,
	ownerSub: string,
): Promise<string[]> {
	const [table] = (await db.execute(
		sql`select to_regclass('public.loyalty_card') is not null as present`,
	)) as unknown as Array<{ present: boolean }>;
	if (!table?.present) return [];
	const rows = (await db.execute(sql`
		select lower(c.country_code) || '-' || c.slug as key
		from loyalty_card lc join chain c on c.id = lc.chain_id
		where lc.owner_sub = ${ownerSub}
		order by 1`)) as unknown as Array<{ key: string }>;
	return rows.map((r) => r.key);
}
