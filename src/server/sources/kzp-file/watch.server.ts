/**
 * Watching a settlement (data-model.md `watched_settlement`): gov-file
 * Prices are written only for Stores in a watched settlement (research R7).
 * 003's My stores calls this when a Shopper picks a Store; a settlement seen
 * for the first time queues `kzp.backfill`, which replays the archived ZIPs.
 */
import { watchedSettlement } from "../../db/schema.server";
import type { Db } from "../../db.server";
import { KZP_BACKFILL } from "./backfill.server";

/** The part of pg-boss this needs. */
export interface JobQueue {
	send(
		name: string,
		data: object,
		options?: { singletonKey?: string },
	): Promise<string | null>;
}

/** Watches `settlementCode`; true when it was new and its backfill is queued. */
export async function watchSettlement(
	db: Db,
	queue: JobQueue,
	settlementCode: string,
): Promise<boolean> {
	if (!/^\d{5}$/.test(settlementCode))
		throw new Error(`not an EKATTE code: "${settlementCode}"`);
	const added = await db
		.insert(watchedSettlement)
		.values({ settlementCode })
		.onConflictDoNothing()
		.returning({ settlementCode: watchedSettlement.settlementCode });
	if (added.length === 0) return false;
	await queue.send(
		KZP_BACKFILL,
		{ settlementCode },
		{ singletonKey: settlementCode },
	);
	return true;
}
