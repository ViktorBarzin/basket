/**
 * `kzp.backfill`: a newly watched settlement gets its gov-file Prices from
 * the archived ZIPs (research R7, data-model.md `watched_settlement`). The
 * job drops that settlement's kzp-file Prices and replays every archived
 * ZIP, oldest first, so the result is the same however often it runs and
 * whether or not a daily run already loaded the settlement. Only Stores in
 * the settlement are touched. Each write holds the kzp-file Source's lock
 * and first checks that no kzp-file Run is open; if one is, the job stops
 * with SourceRunning and pg-boss retries it later, from the start.
 */
import { getLogger } from "@viktorbarzin/log";
import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { z } from "zod";

import { addDays } from "#/lib/dates";
import { createArchive, type RunArchive } from "../../collect/archive.server";
import {
	applyPrices,
	type IntervalRun,
	type PriceObservation,
} from "../../collect/intervals.server";
import {
	COLLECT_EXPIRE_SECONDS,
	ensureQueue,
} from "../../collect/queues.server";
import { lockSource } from "../../collect/run.server";
import {
	chain,
	kzpFile,
	price,
	product,
	run,
	source,
	store,
} from "../../db/schema.server";
import type { Db, Tx } from "../../db.server";
import { dbLedger, KZP_SLUG } from "./ledger.server";
import { type KzpRow, kzpSize, readZip, SOFIA } from "./parse.server";

const log = getLogger("basket.kzp");

export const KZP_BACKFILL = "kzp.backfill";

/** A kzp-file Run is open, so the backfill waits for pg-boss's retry. */
export class SourceRunning extends Error {
	constructor(readonly runId: string) {
		super(`kzp-file Run ${runId} is running`);
		this.name = "SourceRunning";
	}
}

/** Retries while a kzp-file Run may still be open: 6 times, 30 minutes apart. */
export const BACKFILL_RETRY = { retryLimit: 6, retryDelay: 1800 } as const;

/**
 * Runs `write` in a transaction that holds the kzp-file Source's lock, once
 * no kzp-file Run younger than its job expiry is open.
 */
async function whileNoRun<T>(
	db: Db,
	sourceId: string,
	write: (tx: Tx) => Promise<T>,
): Promise<T> {
	return db.transaction(async (tx) => {
		await lockSource(tx, sourceId);
		const [open] = await tx
			.select({ id: run.id })
			.from(run)
			.where(
				and(
					eq(run.sourceId, sourceId),
					eq(run.outcome, "running"),
					gt(
						run.startedAt,
						new Date(Date.now() - COLLECT_EXPIRE_SECONDS * 1000),
					),
				),
			)
			.limit(1);
		if (open) throw new SourceRunning(open.id);
		return write(tx);
	});
}

export const backfillJobData = z.object({
	settlementCode: z.string().regex(/^\d{5}$/),
});

export interface BackfillResult {
	/** The file dates replayed, oldest first. */
	files: string[];
	pricesChanged: number;
}

interface SettlementRow {
	row: KzpRow;
	eik: string;
	chainName: string;
}

async function chainId(
	tx: Tx,
	cache: Map<string, string>,
	eik: string,
	name: string,
): Promise<string> {
	const cached = cache.get(eik);
	if (cached) return cached;
	const [found] = await tx
		.select({ id: chain.id })
		.from(chain)
		.where(eq(chain.kzpEik, eik));
	let id = found?.id;
	if (!id) {
		const [created] = await tx
			.insert(chain)
			.values({ countryCode: "BG", slug: `eik-${eik}`, name, kzpEik: eik })
			.returning({ id: chain.id });
		id = created?.id;
	}
	if (!id) throw new Error(`chain ${eik} could not be written`);
	cache.set(eik, id);
	return id;
}

async function storeId(
	tx: Tx,
	cache: Map<string, string>,
	chain: string,
	row: KzpRow,
): Promise<string> {
	const key = `${chain}|${row.storeKey}`;
	const cached = cache.get(key);
	if (cached) return cached;
	const [found] = await tx
		.select({ id: store.id })
		.from(store)
		.where(and(eq(store.chainId, chain), eq(store.externalKey, row.storeKey)));
	let id = found?.id;
	if (!id) {
		const [created] = await tx
			.insert(store)
			.values({
				chainId: chain,
				name: row.storeKey,
				externalKey: row.storeKey,
				settlementCode: row.settlementCode,
				city: row.settlementCode === SOFIA ? "София" : "",
			})
			.returning({ id: store.id });
		id = created?.id;
	}
	if (!id) throw new Error(`store ${row.storeKey} could not be written`);
	cache.set(key, id);
	return id;
}

/** The current Product per code of one Chain, created when missing. */
async function productIds(
	tx: Tx,
	chain: string,
	rows: readonly KzpRow[],
	typeIds: ReadonlyMap<number, string>,
	runId: string,
): Promise<Map<string, string>> {
	const byCode = new Map<string, KzpRow>();
	for (const r of rows) byCode.set(r.code, r);
	const codes = [...byCode.keys()];
	const ids = new Map<string, string>();
	for (let i = 0; i < codes.length; i += 1000) {
		const found = await tx
			.select({ id: product.id, code: product.code })
			.from(product)
			.where(
				and(
					eq(product.chainId, chain),
					inArray(product.code, codes.slice(i, i + 1000)),
					isNull(product.supersededBy),
				),
			);
		for (const f of found) ids.set(f.code, f.id);
	}
	for (const [code, r] of byCode) {
		if (ids.has(code)) continue;
		const size = kzpSize(r.name);
		const typeId = typeIds.get(r.category) ?? null;
		const [created] = await tx
			.insert(product)
			.values({
				chainId: chain,
				code,
				name: r.name,
				sizeQuantity: size?.quantity ?? null,
				sizeUnit: size?.unit ?? null,
				packCount: size?.packCount ?? 1,
				...(size ? { sourceSize: size } : {}),
				raw: { code, name: r.name, category: r.category },
				productTypeId: typeId,
				typeSource: typeId ? "rule" : null,
				firstSeenRunId: runId,
			})
			.returning({ id: product.id });
		if (created) ids.set(code, created.id);
	}
	return ids;
}

/** Replays the archived ZIPs for one settlement; see the module comment. */
export async function backfillSettlement(opts: {
	db: Db;
	archive: RunArchive;
	settlementCode: string;
}): Promise<BackfillResult> {
	const { db, archive, settlementCode } = opts;
	const [kzp] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, KZP_SLUG));
	if (!kzp) throw new Error(`no Source "${KZP_SLUG}"`);
	const [latest] = await db
		.select({ id: run.id })
		.from(run)
		.where(eq(run.sourceId, kzp.id))
		.orderBy(desc(run.startedAt))
		.limit(1);
	const files = await db.select().from(kzpFile).orderBy(asc(kzpFile.fileDate));
	const typeIds = await dbLedger(db).typeIdsByCategory();
	const settlementStores = db
		.select({ id: store.id })
		.from(store)
		.where(eq(store.settlementCode, settlementCode));

	await whileNoRun(db, kzp.id, (tx) =>
		tx
			.delete(price)
			.where(
				and(
					eq(price.sourceId, kzp.id),
					inArray(price.storeId, settlementStores),
				),
			),
	);

	const result: BackfillResult = { files: [], pricesChanged: 0 };
	const chains = new Map<string, string>();
	const stores = new Map<string, string>();
	for (const file of files) {
		const runId = file.loadedRunId ?? latest?.id;
		if (!runId) break;
		const body = await archive.get(file.archiveKey);
		if (body === null) {
			log.warning("archived ZIP missing", { key: file.archiveKey });
			continue;
		}
		const rows: SettlementRow[] = [];
		try {
			for await (const f of readZip(body)) {
				if (typeof f === "string") continue;
				for await (const r of f.rows)
					if (typeof r !== "string" && r.settlementCode === settlementCode)
						rows.push({ row: r, eik: f.chain.eik, chainName: f.chain.name });
			}
		} catch (err) {
			log.warning("archived ZIP unreadable", {
				key: file.archiveKey,
				error: err instanceof Error ? err.message : String(err),
			});
			continue;
		}
		const interval: IntervalRun = {
			sourceId: kzp.id,
			runId,
			forDate: file.fileDate,
			coverage: "snapshot",
		};
		result.pricesChanged += await whileNoRun(db, kzp.id, async (tx) => {
			const byChain = new Map<string, SettlementRow[]>();
			for (const r of rows) {
				const id = await chainId(tx, chains, r.eik, r.chainName);
				const list = byChain.get(id) ?? [];
				list.push(r);
				byChain.set(id, list);
			}
			const observations: PriceObservation[] = [];
			for (const [id, list] of byChain) {
				const products = await productIds(
					tx,
					id,
					list.map((r) => r.row),
					typeIds,
					runId,
				);
				for (const { row } of list) {
					const productId = products.get(row.code);
					if (!productId) continue;
					const storeIdValue = await storeId(tx, stores, id, row);
					const base = {
						productId,
						storeId: storeIdValue,
						validFrom: null,
						validTo: null,
					};
					observations.push({
						...base,
						kind: "shelf",
						amountMinor: row.shelfMinor,
						mayIncludeCard: false,
					});
					if (row.promoMinor !== null)
						observations.push({
							...base,
							kind: "promo",
							amountMinor: row.promoMinor,
							mayIncludeCard: true,
						});
				}
			}
			const seen = new Set<number>();
			const changed = await applyPrices(tx, interval, observations, seen);
			// A snapshot: what the day did not list at these Stores closes,
			// except rows first seen on a later day.
			const open = await tx
				.select({ id: price.id })
				.from(price)
				.where(
					and(
						eq(price.sourceId, kzp.id),
						isNull(price.seenTo),
						inArray(price.storeId, settlementStores),
						lte(price.seenFrom, file.fileDate),
					),
				);
			const missing = open.map((o) => o.id).filter((id) => !seen.has(id));
			for (let i = 0; i < missing.length; i += 1000)
				await tx
					.update(price)
					.set({
						seenTo: sql`greatest(${price.seenFrom}, ${addDays(file.fileDate, -1)}::date)`,
					})
					.where(inArray(price.id, missing.slice(i, i + 1000)));
			return changed;
		});
		result.files.push(file.fileDate);
	}
	log.info("settlement backfilled", {
		settlement: settlementCode,
		files: result.files.length,
		prices_changed: result.pricesChanged,
	});
	return result;
}

/** Registers the `kzp.backfill` worker: one settlement at a time. */
export async function startKzpBackfill(opts: {
	boss: PgBoss;
	db: Db;
	archive?: RunArchive;
}): Promise<void> {
	const archive = opts.archive ?? createArchive();
	await ensureQueue(opts.boss, KZP_BACKFILL, {
		policy: "stately",
		...BACKFILL_RETRY,
		expireInSeconds: COLLECT_EXPIRE_SECONDS,
	});
	await opts.boss.work(KZP_BACKFILL, { localConcurrency: 1 }, async ([job]) => {
		const data = backfillJobData.parse(job?.data);
		return backfillSettlement({
			db: opts.db,
			archive,
			settlementCode: data.settlementCode,
		});
	});
}
