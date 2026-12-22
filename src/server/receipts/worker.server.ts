/**
 * The Receipt jobs on the worker (research R2, R7): `receipt.read` and
 * `receipt.match`, one at a time each, so with `types.assign` the worker
 * runs few Claude calls at once. A read that throws ends `failed`, never
 * stuck in `reading`. A read job that ends without its handler, because a
 * deploy stopped the worker or the job passed its expiry, goes to the
 * `receipt.read-lost` dead-letter queue, whose handler ends the Receipt
 * `failed` too, so the Shopper can submit it again. A match that fails is
 * tried once more after a minute, and otherwise the Shopper picks the
 * types by hand.
 */
import { getLogger } from "@viktorbarzin/log";
import type { PgBoss } from "pg-boss";
import { z } from "zod";

import { bucket } from "../bucket.server";
import type { ClaudeClient } from "../claude/client.server";
import type { Db } from "../db.server";
import {
	RECEIPT_MATCH,
	RECEIPT_READ,
	RECEIPT_READ_LOST,
} from "./common.server";
import { matchReceipt } from "./match.server";
import { failRead, readReceipt } from "./read.server";

const log = getLogger("basket.receipts");
const JobData = z.object({ receiptId: z.uuid() });

/** The Receipt queues; the dead-letter queue first, since `receipt.read` names it. */
export async function createReceiptQueues(boss: PgBoss): Promise<void> {
	await boss.createQueue(RECEIPT_READ_LOST, { retryLimit: 3, retryDelay: 60 });
	await boss.createQueue(RECEIPT_READ, {
		retryLimit: 0,
		deadLetter: RECEIPT_READ_LOST,
	});
	await boss.createQueue(RECEIPT_MATCH, { retryLimit: 1, retryDelay: 60 });
}

export async function startReceiptJobs(opts: {
	boss: PgBoss;
	db: Db;
	claude: ClaudeClient;
}): Promise<void> {
	const { boss, db, claude } = opts;
	await createReceiptQueues(boss);
	await boss.work(RECEIPT_READ_LOST, { localConcurrency: 1 }, async ([job]) => {
		const { receiptId } = JobData.parse(job?.data);
		await failRead(db, receiptId, "the read job ended without an answer");
		return { status: "failed" };
	});
	await boss.work(RECEIPT_READ, { localConcurrency: 1 }, async ([job]) => {
		const { receiptId } = JobData.parse(job?.data);
		try {
			const status = await readReceipt(
				{ db, claude, files: bucket(), queue: boss },
				receiptId,
			);
			log.info("receipt read", { receipt_id: receiptId, status });
			return { status };
		} catch (err) {
			log.exception("receipt read failed", err, { receipt_id: receiptId });
			await failRead(
				db,
				receiptId,
				err instanceof Error ? err.message : String(err),
			);
			return { status: "failed" };
		}
	});
	await boss.work(RECEIPT_MATCH, { localConcurrency: 1 }, async ([job]) => {
		const { receiptId } = JobData.parse(job?.data);
		const result = await matchReceipt({ db, claude }, receiptId);
		log.info("receipt matched", { receipt_id: receiptId, ...result });
		return result;
	});
}
