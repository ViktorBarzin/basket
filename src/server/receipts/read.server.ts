/**
 * The `receipt.read` job (research R2, contracts/claude-calls.md
 * "receipt.read"): every tile, in paper order, in one `sonnet` call through
 * claude-agent-service. The answer is checked with zod and written as the
 * Receipt's Store, date, total and lines (receipt.reads-lines). Parts the
 * model could not read are kept and named; no line is guessed
 * (receipt.unreadable-said). A failed call is tried once more; a second
 * failure ends `failed`, and the Shopper can submit again.
 */
import { getLogger } from "@viktorbarzin/log";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { receiptKeys } from "#/lib/query-keys";
import { type Bucket, getStream } from "../bucket.server";
import {
	type ClaudeClient,
	ClaudeError,
	type ContentPart,
} from "../claude/client.server";
import {
	type LineKind,
	type QuantityUnit,
	type ReceiptStatus,
	receipt,
	receiptLine,
	receiptTile,
} from "../db/schema.server";
import type { Db } from "../db.server";
import { realtime } from "../realtime.server";
import type { JobQueue } from "../sources/kzp-file/watch.server";
import { RECEIPT_MATCH, signedAmount, topicOf } from "./common.server";
import {
	afterToday,
	countryOfCurrency,
	findChain,
	preselect,
	realLocalTime,
	storeCandidates,
} from "./store.server";

const log = getLogger("basket.receipts");

export const READ_MODEL = "sonnet" as const;

const readLine = z.object({
	name: z.string().trim().min(1).max(200),
	quantity: z.number().positive().nullable().default(null),
	unit: z.enum(["piece", "kg"]).nullable().default(null),
	amount: z.number().nullable(),
	kind: z.enum(["item", "discount", "deposit"]).default("item"),
	adjusts: z.number().int().min(0).nullable().default(null),
});

export const readAnswer = z.object({
	chain: z.string().nullable().default(null),
	store_name: z.string().nullable().default(null),
	store_address: z.string().nullable().default(null),
	purchased_at: z.string().nullable().default(null),
	currency: z.string().nullable().default(null),
	total: z.number().nullable().default(null),
	receipt_number: z.string().nullable().default(null),
	lines: z.array(readLine).max(300),
	unreadable: z
		.array(z.object({ where: z.string(), reason: z.string() }))
		.default([]),
});
export type ReadAnswer = z.infer<typeof readAnswer>;

export const READ_SYSTEM = `You read photos of one paper shop receipt. The images are tiles of the same receipt, top to bottom, and may overlap: never count an overlapped line twice.
Answer one JSON object and nothing else:
{"chain":"Tesco","store_name":"Tesco Express","store_address":"...","purchased_at":"2026-12-20T18:42","currency":"GBP","total":23.45,"receipt_number":"4281",
 "lines":[{"name":"TESCO SEMI SKIM MILK 4PT","quantity":1,"unit":"piece","amount":1.75,"kind":"item","adjusts":null},
          {"name":"CLUBCARD PRICE SAVING","quantity":1,"unit":"piece","amount":-0.30,"kind":"discount","adjusts":0}],
 "unreadable":[{"where":"bottom third, after line 14","reason":"blurred"}]}
Rules:
- Read only what is printed. Never guess or invent a line, a name or an amount.
- Any field you cannot read is null. Do not fill it in.
- List each part you could not read in "unreadable", saying where it is and why.
- amount is the line's printed amount in the currency, as a decimal; discounts and savings are negative.
- kind is "item" for a thing bought, "discount" for a saving, coupon or loyalty price, "deposit" for a bottle or container deposit.
- adjusts is the index in "lines" of the item a discount or deposit belongs to, or null.
- A loose item sold by weight has unit "kg" and its weight in kg as quantity. Otherwise unit is "piece" and quantity the number of packs (1 when none is printed).
- Keep each line's name in the shop's own wording and language.
- purchased_at is the printed local date and time, as YYYY-MM-DDTHH:MM.
- currency is the ISO code: GBP for the UK, EUR for Bulgaria.`;

/**
 * The printed purchase time to save, or null. A time that is not a real
 * date and time, or a day after today in the Receipt's Country, is named
 * in `unreadable` instead: the Shopper types the date, and a misread year
 * never closes the shared Prices of today.
 */
function purchaseTime(
	printed: string | null,
	timeZone: string | null,
	unreadable: { where: string; reason: string }[],
): string | null {
	const text = printed?.trim();
	if (!text) return null;
	const local = realLocalTime(text);
	if (local === null) {
		unreadable.push({
			where: "purchase date",
			reason: `"${text}" is not a real date and time`,
		});
		return null;
	}
	if (timeZone && afterToday(local.slice(0, 10), timeZone)) {
		unreadable.push({
			where: "purchase date",
			reason: `"${text}" is later than today`,
		});
		return null;
	}
	return local;
}

export function toMinor(amount: number): number {
	return Math.round(amount * 100);
}

export interface ReadLineRow {
	position: number;
	name: string;
	quantity: number;
	quantityUnit: QuantityUnit;
	amountMinor: number;
	kind: LineKind;
	/** The position of the item line this one adjusts. */
	adjusts: number | null;
}

/**
 * The answer's lines as rows. A line with no readable amount is not saved:
 * it is named as unreadable instead, so the Shopper adds it by hand.
 */
export function linesOf(answer: ReadAnswer): {
	lines: ReadLineRow[];
	unreadable: { where: string; reason: string }[];
} {
	const unreadable = [...answer.unreadable];
	const kept = new Map<number, number>();
	const lines: ReadLineRow[] = [];
	answer.lines.forEach((line, index) => {
		if (line.amount === null) {
			unreadable.push({
				where: `line ${index + 1}, "${line.name}"`,
				reason: "amount not readable",
			});
			return;
		}
		kept.set(index, lines.length);
		lines.push({
			position: lines.length,
			name: line.name,
			quantity: line.quantity ?? 1,
			quantityUnit: line.unit ?? "piece",
			amountMinor: signedAmount(line.kind, toMinor(line.amount)),
			kind: line.kind,
			adjusts: line.adjusts,
		});
	});
	for (const row of lines) {
		if (row.kind === "item" || row.adjusts === null) {
			row.adjusts = null;
			continue;
		}
		const target = kept.get(row.adjusts);
		row.adjusts =
			target !== undefined && lines[target]?.kind === "item" ? target : null;
	}
	return { lines, unreadable };
}

async function tileParts(
	db: Db,
	files: Bucket,
	receiptId: string,
): Promise<ContentPart[]> {
	const tiles = await db
		.select()
		.from(receiptTile)
		.where(eq(receiptTile.receiptId, receiptId))
		.orderBy(asc(receiptTile.position));
	const parts: ContentPart[] = [];
	for (const tile of tiles) {
		const found = await getStream(files, tile.objectKey);
		if (!found) throw new Error(`tile ${tile.objectKey} is missing`);
		const bytes = Buffer.from(await new Response(found.body).arrayBuffer());
		parts.push({
			type: "image_url",
			image_url: { url: `data:image/jpeg;base64,${bytes.toString("base64")}` },
		});
	}
	return parts;
}

export interface ReadDeps {
	db: Db;
	claude: ClaudeClient;
	/** Null when no bucket is set up: the read fails at once. */
	files: Bucket | null;
	queue: JobQueue;
}

/**
 * Ends a read that cannot go on, and the Shopper can submit again. The
 * technical detail stays in `read_error` and the log; the Shopper sees a
 * plain message instead (receipt.failedLead).
 */
export async function failRead(
	db: Db,
	receiptId: string,
	error: string,
): Promise<void> {
	log.warning("receipt read gave up", { receipt_id: receiptId, error });
	await db.transaction(async (tx) => {
		const [row] = await tx
			.update(receipt)
			.set({
				status: "failed",
				readError: error.slice(0, 500),
				readAt: new Date(),
			})
			.where(and(eq(receipt.id, receiptId), eq(receipt.status, "reading")))
			.returning({ ownerSub: receipt.ownerSub });
		if (row)
			await realtime.publishInTx(tx, topicOf(row.ownerSub), {
				type: "invalidate",
				keys: [receiptKeys.all],
				source: null,
			});
	});
}

async function receiptStatus(
	db: Db,
	receiptId: string,
): Promise<ReceiptStatus | undefined> {
	const [row] = await db
		.select({ status: receipt.status })
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	return row?.status;
}

/** Reads one `reading` Receipt; any other status is left alone. Returns the status after. */
export async function readReceipt(
	deps: ReadDeps,
	receiptId: string,
): Promise<ReceiptStatus> {
	const { db } = deps;
	const [found] = await db
		.select()
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	if (!found || found.status !== "reading") return found?.status ?? "failed";
	const topic = topicOf(found.ownerSub);
	if (deps.files === null) {
		await failRead(db, receiptId, "no bucket is set up");
		return "failed";
	}
	const images = await tileParts(db, deps.files, receiptId);
	const user: ContentPart[] = [
		{
			type: "text",
			text: `Read this receipt. It is ${images.length} tile${images.length === 1 ? "" : "s"}, top to bottom.`,
		},
		...images,
	];

	let answer: ReadAnswer | null = null;
	let lastError = "";
	for (let attempt = 1; attempt <= 2 && answer === null; attempt += 1) {
		try {
			answer = await deps.claude.completeJson({
				model: READ_MODEL,
				system: READ_SYSTEM,
				user,
				schema: readAnswer,
			});
		} catch (err) {
			if (!(err instanceof ClaudeError)) throw err;
			lastError = err.message.slice(0, 500);
			log.warning("receipt read failed", {
				receipt_id: receiptId,
				attempt,
				error: lastError,
			});
		}
	}

	if (answer === null) {
		await failRead(db, receiptId, lastError);
		return "failed";
	}

	const read = answer;
	const { lines, unreadable } = linesOf(read);
	const home = await countryOfCurrency(db, read.currency);
	const chainFound = await findChain(db, read.chain, home?.code ?? null);
	const candidates = chainFound
		? await storeCandidates(db, chainFound.id, {
				name: read.store_name,
				address: read.store_address,
			})
		: [];
	const storeId = preselect(candidates);
	const timeZone =
		home?.timeZone ??
		(chainFound?.countryCode === "BG" ? "Europe/Sofia" : null) ??
		(chainFound ? "Europe/London" : null);
	const local = purchaseTime(read.purchased_at, timeZone, unreadable);
	const status: ReceiptStatus = unreadable.length > 0 ? "unreadable" : "read";

	const written = await db.transaction(async (tx) => {
		// A read that ran past the job's expiry may find the Receipt already
		// failed by the dead-letter job; it then writes nothing.
		const [current] = await tx
			.select({ status: receipt.status })
			.from(receipt)
			.where(eq(receipt.id, receiptId))
			.for("update");
		if (current?.status !== "reading") return false;
		await tx.delete(receiptLine).where(eq(receiptLine.receiptId, receiptId));
		// Every line first, then the links: a discount may be printed above its item.
		const ids: string[] = [];
		for (const line of lines) {
			const [row] = await tx
				.insert(receiptLine)
				.values({
					receiptId,
					position: line.position,
					name: line.name,
					quantity: line.quantity,
					quantityUnit: line.quantityUnit,
					amountMinor: line.amountMinor,
					kind: line.kind,
				})
				.returning({ id: receiptLine.id });
			if (!row) throw new Error("receipt_line insert returned no row");
			ids.push(row.id);
		}
		for (const [index, line] of lines.entries()) {
			const lineId = ids[index];
			const target = line.adjusts === null ? undefined : ids[line.adjusts];
			if (lineId === undefined || target === undefined) continue;
			await tx
				.update(receiptLine)
				.set({ adjustsLineId: target })
				.where(eq(receiptLine.id, lineId));
		}
		await tx
			.update(receipt)
			.set({
				status,
				chainId: chainFound?.id ?? null,
				storeId,
				purchasedAt:
					local && timeZone
						? sql`(${local}::timestamp at time zone ${timeZone})`
						: null,
				totalMinor: read.total === null ? null : toMinor(read.total),
				currency: read.currency?.trim().toUpperCase() || null,
				receiptNumber: read.receipt_number?.trim() || null,
				unreadable,
				readStore: {
					chain: read.chain,
					name: read.store_name,
					address: read.store_address,
				},
				readRaw: read,
				readError: null,
				readAt: new Date(),
			})
			.where(eq(receipt.id, receiptId));
		await realtime.publishInTx(tx, topic, {
			type: "invalidate",
			keys: [receiptKeys.all],
			source: null,
		});
		return true;
	});
	if (!written) return (await receiptStatus(db, receiptId)) ?? "failed";

	if (lines.some((l) => l.kind === "item"))
		await deps.queue.send(
			RECEIPT_MATCH,
			{ receiptId },
			{ singletonKey: receiptId },
		);
	return status;
}
