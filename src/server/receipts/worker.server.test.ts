/**
 * The Receipt jobs on pg-boss (research R2): a `receipt.read` job that ends
 * without its handler's catch, such as a worker stopped by a deploy or a
 * job past its expiry, still ends the Receipt `failed`, so the Shopper can
 * submit it again.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import { createClaudeClient } from "../claude/client.server";
import { bossOptions } from "../collect/worker.server";
import { receipt } from "../db/schema.server";
import { RECEIPT_READ } from "./common.server";
import { createReceiptQueues, startReceiptJobs } from "./worker.server";

let database: SeededDatabase;
let boss: PgBoss;
let claude: FakeClaude;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_worker_test");
	claude = startFakeClaude();
	boss = new PgBoss({
		...bossOptions({ url: database.url, passwordFile: null }),
		supervise: false,
	});
	await boss.start();
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await boss?.stop({ graceful: false });
	claude?.stop();
	await database?.drop();
});

async function statusOf(receiptId: string): Promise<string | undefined> {
	const [row] = await database.db
		.select({ status: receipt.status })
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	return row?.status;
}

describe.skipIf(!testAdminUrl)("the Receipt jobs", () => {
	test("receipt.unreadable-said: a receipt.read job that expires without its handler ending ends the Receipt failed", async () => {
		const [row] = await database.db
			.insert(receipt)
			.values({ ownerSub: "worker-a", status: "reading" })
			.returning({ id: receipt.id });
		const receiptId = row?.id ?? "";
		await createReceiptQueues(boss);
		await boss.send(RECEIPT_READ, { receiptId }, { expireInSeconds: 1 });
		// A worker takes the job and is then stopped: nothing settles it.
		const [taken] = await boss.fetch(RECEIPT_READ);
		expect(taken?.data).toEqual({ receiptId });
		await Bun.sleep(1500);
		await boss.supervise(RECEIPT_READ);
		await startReceiptJobs({
			boss,
			db: database.db,
			claude: createClaudeClient(claude.settings, { timeoutMs: 5000 }),
		});
		const deadline = Date.now() + 15_000;
		while ((await statusOf(receiptId)) === "reading" && Date.now() < deadline)
			await Bun.sleep(100);
		expect(await statusOf(receiptId)).toBe("failed");
		expect(claude.requests.length).toBe(0);
	}, 30_000);
});
