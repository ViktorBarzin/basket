/**
 * Submitting a Receipt's tiles (research R4, receipt.no-duplicates): the
 * same photo links to an earlier Receipt only when that one was read.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import type { ReceiptStatus } from "#/lib/receipt-status";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { makeReceipt } from "#/test/receipts-data.server";
import { receipt, receiptTile } from "../db/schema.server";
import { RECEIPT_READ } from "./common.server";
import { submitReceipt, tileKey } from "./tiles.server";

let database: SeededDatabase;
const sent: { name: string; data: object }[] = [];
const queue = {
	send: async (name: string, data: object) => {
		sent.push({ name, data });
		return "job";
	},
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_tiles_test");
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

/** A Receipt in `status` whose tiles have these hashes, in paper order. */
async function withTiles(
	owner: string,
	status: ReceiptStatus,
	hashes: string[],
): Promise<string> {
	const { receiptId } = await makeReceipt(database.db, {
		ownerSub: owner,
		status,
	});
	for (const [position, sha256] of hashes.entries())
		await database.db.insert(receiptTile).values({
			receiptId,
			position,
			objectKey: tileKey(owner, receiptId, position),
			sha256,
			bytes: 10,
		});
	return receiptId;
}

async function statusOf(receiptId: string): Promise<ReceiptStatus | null> {
	const [row] = await database.db
		.select({ status: receipt.status })
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	return row?.status ?? null;
}

describe.skipIf(!testAdminUrl)("submitReceipt", () => {
	test("receipt.no-duplicates: the same photo as a Receipt already read answers same_photo with that Receipt", async () => {
		const earlier = await withTiles("tiles-a", "read", ["a1", "a2"]);
		const again = await withTiles("tiles-a", "uploading", ["a1", "a2"]);
		expect(await submitReceipt(database.db, queue, "tiles-a", again)).toEqual({
			status: "same_photo",
			receiptId: earlier,
		});
		expect(await statusOf(again)).toBe("uploading");
	});

	test("receipt.no-duplicates: the same photo as a Receipt left uploading or failed is read, not linked", async () => {
		await withTiles("tiles-b", "uploading", ["b1"]);
		await withTiles("tiles-b", "failed", ["b1"]);
		const fresh = await withTiles("tiles-b", "uploading", ["b1"]);
		sent.length = 0;
		expect(await submitReceipt(database.db, queue, "tiles-b", fresh)).toEqual({
			status: "reading",
		});
		expect(await statusOf(fresh)).toBe("reading");
		expect(sent).toEqual([{ name: RECEIPT_READ, data: { receiptId: fresh } }]);
	});
});
