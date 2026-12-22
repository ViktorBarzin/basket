/**
 * pg-boss queue settings for the worker's long jobs. pg-boss fails a job
 * that stays active past `expireInSeconds` (15 minutes by default), aborts
 * its `job.signal` and may start its retry while the first handler still
 * runs. A first full КЗП load, a leaflet read page by page through Claude,
 * or ten `types.assign` batches can each pass 15 minutes, so their queues
 * get more room, and their handlers stop on `job.signal`.
 */
import type { PgBoss, Queue } from "pg-boss";

/** `collect.<slug>` and `kzp.backfill`. */
export const COLLECT_EXPIRE_SECONDS = 2 * 60 * 60;
/** `types.assign`: up to 10 batches of up to 16 calls of up to 180 s, cut short by the signal. */
export const ASSIGN_EXPIRE_SECONDS = 60 * 60;

/**
 * Creates the queue, or brings an existing one to `options`: createQueue
 * leaves a queue that exists as it was. The policy is set only at creation.
 */
export async function ensureQueue(
	boss: PgBoss,
	name: string,
	options: Omit<Queue, "name">,
): Promise<void> {
	await boss.createQueue(name, options);
	const {
		policy: _policy,
		partition: _partition,
		deadLetter: _deadLetter,
		retryDelayMax: _retryDelayMax,
		heartbeatSeconds: _heartbeatSeconds,
		...settable
	} = options;
	if (Object.keys(settable).length > 0) await boss.updateQueue(name, settable);
}
