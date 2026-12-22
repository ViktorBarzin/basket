/**
 * The Receipt jobs on the worker (research R2, R7): `receipt.read` and
 * `receipt.match`, one at a time each, so with `types.assign` the worker
 * runs few Claude calls at once. A read that throws ends `failed`, never
 * stuck in `reading`; a match that fails is tried once more after a minute,
 * and otherwise the Shopper picks the types by hand.
 */
import { getLogger } from "@viktorbarzin/log";
import type { PgBoss } from "pg-boss";
import { z } from "zod";

import { bucket } from "../bucket.server";
import type { ClaudeClient } from "../claude/client.server";
import type { Db } from "../db.server";
import { RECEIPT_MATCH, RECEIPT_READ } from "./common.server";
import { matchReceipt } from "./match.server";
import { failRead, readReceipt } from "./read.server";

const log = getLogger("basket.receipts");
const JobData = z.object({ receiptId: z.uuid() });

export async function startReceiptJobs(opts: {
	boss: PgBoss;
	db: Db;
	claude: ClaudeClient;
}): Promise<void> {
	const { boss, db, claude } = opts;
	await boss.createQueue(RECEIPT_READ, { retryLimit: 0 });
	await boss.createQueue(RECEIPT_MATCH, { retryLimit: 1, retryDelay: 60 });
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
