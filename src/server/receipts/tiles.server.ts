/**
 * Receipt photos (research R1, R4, R11). The page cuts a photo into JPEG
 * tiles and sends each as a raw body; each tile streams into the bucket at
 * `receipts/<sub>/<receiptId>/<n>.jpg` while it is hashed and counted, so a
 * tile never sits in memory whole. The stored tiles are the Receipt's photo
 * (receipt.keeps-photo), readable only by its Shopper.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, asc, eq, ne, notInArray, sql } from "drizzle-orm";

import { receiptKeys } from "#/lib/query-keys";
import { nextStatus, takesTiles } from "#/lib/receipt-status";
import {
	type Bucket,
	getStream,
	putStream,
	type StoredObject,
} from "../bucket.server";
import { receipt, receiptTile } from "../db/schema.server";
import type { Db } from "../db.server";
import { realtime } from "../realtime.server";
import type { JobQueue } from "../sources/kzp-file/watch.server";
import { MAX_TILE_BYTES, type TileRequest } from "./api.server";
import { ownedReceipt, RECEIPT_READ, topicOf } from "./common.server";

export function tileKey(
	ownerSub: string,
	receiptId: string,
	position: number,
): string {
	return `receipts/${ownerSub}/${receiptId}/${position}.jpg`;
}

export async function createReceipt(
	db: Db,
	ownerSub: string,
): Promise<{ receiptId: string; status: "uploading" }> {
	const [row] = await db
		.insert(receipt)
		.values({ ownerSub })
		.returning({ id: receipt.id });
	if (!row) throw new Error("receipt insert returned no row");
	return { receiptId: row.id, status: "uploading" };
}

class TooLarge extends Error {}

function tooLarge(): ApiError {
	return new ApiError(
		413,
		"payload_too_large",
		`a tile is at most ${MAX_TILE_BYTES} bytes`,
	);
}

/** Streams one tile into the bucket and records it; a second upload to a position replaces it. */
export async function putTile(
	db: Db,
	files: Bucket,
	ownerSub: string,
	receiptId: string,
	tile: TileRequest,
	body: ReadableStream<Uint8Array>,
): Promise<{ position: number; sha256: string }> {
	const owned = await ownedReceipt(db, ownerSub, receiptId);
	if (!takesTiles(owned.status))
		throw new ApiError(
			409,
			"receipt_not_open",
			`this Receipt is ${owned.status} and takes no more tiles`,
		);
	if (tile.declaredBytes !== null && tile.declaredBytes > MAX_TILE_BYTES)
		throw tooLarge();

	const hasher = new Bun.CryptoHasher("sha256");
	let bytes = 0;
	const counted = body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				bytes += chunk.byteLength;
				if (bytes > MAX_TILE_BYTES) {
					controller.error(new TooLarge());
					return;
				}
				hasher.update(chunk);
				controller.enqueue(chunk);
			},
		}),
	);
	const key = tileKey(ownerSub, receiptId, tile.position);
	try {
		await putStream(files, key, counted, "image/jpeg");
	} catch (err) {
		if (bytes > MAX_TILE_BYTES || err instanceof TooLarge) throw tooLarge();
		throw err;
	}
	if (bytes === 0)
		throw new ApiError(400, "invalid_request", "the tile is empty");
	const sha256 = hasher.digest("hex");
	await db
		.insert(receiptTile)
		.values({
			receiptId,
			position: tile.position,
			objectKey: key,
			sha256,
			bytes,
		})
		.onConflictDoUpdate({
			target: [receiptTile.receiptId, receiptTile.position],
			set: { objectKey: key, sha256, bytes },
		});
	return { position: tile.position, sha256 };
}

/** One tile of the Shopper's own Receipt, streamed; null for anyone else's. */
export async function getTile(
	db: Db,
	files: Bucket,
	ownerSub: string,
	receiptId: string,
	position: number,
): Promise<StoredObject | null> {
	const [row] = await db
		.select({ objectKey: receiptTile.objectKey })
		.from(receiptTile)
		.innerJoin(receipt, eq(receipt.id, receiptTile.receiptId))
		.where(
			and(
				eq(receiptTile.receiptId, receiptId),
				eq(receiptTile.position, position),
				eq(receipt.ownerSub, ownerSub),
			),
		);
	if (!row?.objectKey.startsWith(`receipts/${ownerSub}/`)) return null;
	return getStream(files, row.objectKey);
}

export type SubmitResult =
	| { status: "reading" }
	| { status: "same_photo"; receiptId: string };

/**
 * Ends the upload and queues `receipt.read`. Tiles whose hashes equal an
 * earlier Receipt's, in the same order, are that Receipt again: no Claude
 * call, and the page links to it (research R4). Only a Receipt that was
 * submitted and not `failed` counts: one left `uploading` or `failed` was
 * never read, so linking to it would leave the photo unread.
 */
export async function submitReceipt(
	db: Db,
	queue: JobQueue,
	ownerSub: string,
	receiptId: string,
): Promise<SubmitResult> {
	const owned = await ownedReceipt(db, ownerSub, receiptId);
	if (nextStatus(owned.status, "submit") === null)
		throw new ApiError(
			409,
			"receipt_not_open",
			`this Receipt is ${owned.status} and cannot be read again`,
		);
	const tiles = await db
		.select({ sha256: receiptTile.sha256 })
		.from(receiptTile)
		.where(eq(receiptTile.receiptId, receiptId))
		.orderBy(asc(receiptTile.position));
	if (tiles.length === 0)
		throw new ApiError(409, "no_tiles", "upload at least one tile first");
	const hashes = tiles.map((t) => t.sha256).join(",");
	const hashList = sql<string>`string_agg(${receiptTile.sha256}, ',' order by ${receiptTile.position})`;
	const [same] = await db
		.select({ receiptId: receiptTile.receiptId })
		.from(receiptTile)
		.innerJoin(receipt, eq(receipt.id, receiptTile.receiptId))
		.where(
			and(
				eq(receipt.ownerSub, ownerSub),
				ne(receipt.id, receiptId),
				notInArray(receipt.status, ["uploading", "failed"]),
			),
		)
		.groupBy(receiptTile.receiptId)
		.having(sql`${hashList} = ${hashes}`)
		.limit(1);
	if (same) return { status: "same_photo", receiptId: same.receiptId };

	const moved = await db.transaction(async (tx) => {
		const rows = await tx
			.update(receipt)
			.set({ status: "reading", readError: null })
			.where(and(eq(receipt.id, receiptId), eq(receipt.status, owned.status)))
			.returning({ id: receipt.id });
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [receiptKeys.all],
			source: null,
		});
		return rows.length;
	});
	if (moved === 0)
		throw new ApiError(409, "receipt_not_open", "this Receipt changed");
	try {
		await queue.send(RECEIPT_READ, { receiptId }, { singletonKey: receiptId });
	} catch (err) {
		// Not queued: put the Receipt back, so the Shopper can submit again.
		await db
			.update(receipt)
			.set({ status: owned.status })
			.where(and(eq(receipt.id, receiptId), eq(receipt.status, "reading")));
		throw err;
	}
	return { status: "reading" };
}
