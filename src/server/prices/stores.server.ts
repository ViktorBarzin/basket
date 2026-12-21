/**
 * The Stores a Shopper can pick on a type page (contracts/ui.md, the BG
 * Store picker): Bulgarian Stores in a watched settlement, whose gov-file
 * Prices Basket keeps.
 */
import { asc, eq } from "drizzle-orm";

import { chain, store, watchedSettlement } from "../db/schema.server";
import type { Db, Tx } from "../db.server";

export interface StoreOption {
	id: string;
	name: string;
	chain: string;
	city: string;
	address: string | null;
}

export async function listWatchedStores(
	db: Db | Tx,
	opts: { country: "GB" | "BG" },
): Promise<StoreOption[]> {
	return db
		.select({
			id: store.id,
			name: store.name,
			chain: chain.name,
			city: store.city,
			address: store.address,
		})
		.from(store)
		.innerJoin(chain, eq(chain.id, store.chainId))
		.innerJoin(
			watchedSettlement,
			eq(watchedSettlement.settlementCode, store.settlementCode),
		)
		.where(eq(chain.countryCode, opts.country))
		.orderBy(asc(chain.name), asc(store.name))
		.limit(500);
}
