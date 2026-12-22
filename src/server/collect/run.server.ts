/**
 * The run engine (contracts/source-adapter.md, "Run engine results"): one
 * run of one Source. It records the Run, opens the transport, calls the
 * adapter, turns Observations into Products, Stores and Price intervals in
 * transactions of at most 5,000 observations, and ends the Run in exactly
 * one of `ok`, `empty`, `blocked`, `failed` (collect.records-run). The end
 * of the run publishes `priceKeys.all` and `sourceKeys.all` to topic `null`
 * inside its write transaction, and new Products go to `types.assign`.
 */
import { getLogger } from "@viktorbarzin/log";
import { and, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { ZodError } from "zod";

import { addDays, todayIn } from "#/lib/dates";
import { photoUrl } from "#/lib/photo";
import { priceKeys, sourceKeys } from "#/lib/query-keys";
import { parseSize, type Size } from "#/lib/units";
import { type ClaudeClient, createClaudeClient } from "../claude/client.server";
import {
	chain,
	country,
	product,
	type Run,
	run,
	type Source,
	source,
	store,
	watchedSettlement,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import type { CollectRoutes } from "../env.server";
import { realtime } from "../realtime.server";
import type {
	ActiveType,
	Observation,
	SourceAdapter,
} from "../sources/types.server";
import { activeTypes as loadActiveTypes } from "./active-types.server";
import { createArchive, type RunArchive } from "./archive.server";
import {
	ArchiveUnavailable,
	BudgetExhausted,
	EgressUnavailable,
	ParseError,
	RequestFailed,
	SourceBlocked,
	SourceFailed,
	TransportUnavailable,
} from "./errors.server";
import {
	createSourceHttp,
	openTransport,
	type TransportMode,
} from "./http.server";
import {
	applyPrices,
	closeMissing,
	type IntervalRun,
	type PriceObservation,
	supersedeProduct,
} from "./intervals.server";

const log = getLogger("basket.collect");

/** Observations written per transaction (contracts/source-adapter.md). */
export const BATCH_SIZE = 5_000;

export interface RunSourceOptions {
	db: Db;
	adapter: SourceAdapter;
	/** Defaults to today in the Source's Country. */
	forDate?: string;
	mode: TransportMode;
	routes: CollectRoutes;
	/** Defaults to the App's Bucket (or none). */
	archive?: RunArchive;
	/** Defaults to the Country's active types. */
	activeTypes?: ActiveType[];
	/** Defaults to claude-agent-service from env. */
	claude?: ClaudeClient;
	/** Called once with the Chains that got new Products (queues `types.assign`). */
	onNewProducts?: (chainIds: string[]) => Promise<void>;
	signal?: AbortSignal;
	/** For tests: the pause between requests. */
	sleep?: (ms: number) => Promise<void>;
	batchSize?: number;
}

interface Ending {
	outcome: "ok" | "empty" | "blocked" | "failed";
	stopStatus: number | null;
	stopReason: string | null;
	/** A complete day: a snapshot Source may close what it did not see. */
	complete: boolean;
}

function message(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

function endingFor(err: unknown, pricesSeen: number): Ending {
	const byPrices = pricesSeen > 0 ? "ok" : "empty";
	if (err instanceof SourceBlocked)
		return {
			outcome: "blocked",
			stopStatus: err.status,
			stopReason: `http_${err.status}`,
			complete: false,
		};
	if (err instanceof BudgetExhausted)
		return {
			outcome: byPrices,
			stopStatus: null,
			stopReason: "budget_exhausted",
			complete: false,
		};
	const failed = (stopReason: string): Ending => ({
		outcome: "failed",
		stopStatus: null,
		stopReason,
		complete: false,
	});
	if (err instanceof ParseError) return failed(`parse_error: ${err.message}`);
	if (err instanceof ZodError)
		return failed(
			`parse_error: ${err.issues
				.slice(0, 3)
				.map((i) => `${i.path.join(".")} ${i.message}`)
				.join("; ")}`,
		);
	if (err instanceof RequestFailed)
		return failed(
			err.reason === "timeout" ? "timeout" : `network: ${err.detail}`,
		);
	if (err instanceof EgressUnavailable) return failed("egress_unavailable");
	if (err instanceof TransportUnavailable)
		return failed("transport_unavailable");
	if (err instanceof ArchiveUnavailable) return failed("archive_unavailable");
	if (err instanceof SourceFailed) return failed(err.message);
	return failed(`error: ${message(err)}`);
}

/**
 * Holds the Source's lock until the transaction ends. A Run takes it to
 * start, and `kzp.backfill` for each of its writes, so a backfill never
 * writes while a Run of the same Source is open (it checks for one under
 * the lock).
 */
export async function lockSource(tx: Tx, sourceId: string): Promise<void> {
	await tx.execute(
		sql`select pg_advisory_xact_lock(hashtextextended(${`source:${sourceId}`}, 0))`,
	);
}

/**
 * Marks older `running` Runs of the Source abandoned and opens this one. A
 * snapshot Source keeps one Run per day that did not end ok, which a retry
 * replaces; a Run that ended ok is never touched, so a failed rerun of that
 * day cannot hide that the day was collected.
 */
async function startRun(db: Db, src: Source, forDate: string): Promise<string> {
	return db.transaction(async (tx) => {
		await lockSource(tx, src.id);
		await tx
			.update(run)
			.set({
				outcome: "failed",
				stopReason: "abandoned",
				finishedAt: new Date(),
			})
			.where(and(eq(run.sourceId, src.id), eq(run.outcome, "running")));
		const fresh = {
			outcome: "running" as const,
			startedAt: new Date(),
			finishedAt: null,
			pricesSeen: 0,
			pricesChanged: 0,
			productsNew: 0,
			itemsSkipped: 0,
			requestsByStatus: {},
			stopStatus: null,
			stopReason: null,
			archiveKey: null,
		};
		const insert = tx
			.insert(run)
			.values({ sourceId: src.id, coverage: src.coverage, forDate, ...fresh });
		const [row] =
			src.coverage === "snapshot"
				? await insert
						.onConflictDoUpdate({
							target: [run.sourceId, run.forDate],
							targetWhere: sql`${run.coverage} = 'snapshot' and ${run.outcome} <> 'ok'`,
							set: fresh,
						})
						.returning({ id: run.id })
				: await insert.returning({ id: run.id });
		if (!row) throw new Error("run insert returned no row");
		return row.id;
	});
}

/** Resolves Observations to Products and Stores and writes their Prices. */
class Writer {
	pricesSeen = 0;
	pricesChanged = 0;
	productsNew = 0;
	skipped = 0;
	readonly newProductChains = new Set<string>();
	readonly seen = new Set<number>();
	private readonly chainByEik = new Map<string, string>();
	private readonly storeIds = new Map<
		string,
		{ id: string; watched: boolean }
	>();

	constructor(
		private readonly src: Source,
		private readonly interval: IntervalRun,
		private readonly watched: ReadonlySet<string>,
	) {}

	private async chainFor(tx: Tx, o: Observation): Promise<string> {
		if (!o.chainKey) {
			if (this.src.chainId === null)
				throw new ParseError("observation names no Chain");
			return this.src.chainId;
		}
		const cached = this.chainByEik.get(o.chainKey);
		if (cached) return cached;
		const [found] = await tx
			.select({ id: chain.id })
			.from(chain)
			.where(eq(chain.kzpEik, o.chainKey));
		let id = found?.id;
		if (!id) {
			const [created] = await tx
				.insert(chain)
				.values({
					countryCode: this.src.countryCode,
					slug: `eik-${o.chainKey}`,
					name: o.chainName ?? o.chainKey,
					kzpEik: o.chainKey,
				})
				.returning({ id: chain.id });
			if (!created) throw new Error("chain insert returned no row");
			id = created.id;
		}
		this.chainByEik.set(o.chainKey, id);
		return id;
	}

	private async storeFor(
		tx: Tx,
		chainId: string,
		o: Observation,
	): Promise<{ id: string; watched: boolean } | null> {
		if (o.storeKey === null) return null;
		const cacheKey = `${chainId}|${o.storeKey}`;
		const cached = this.storeIds.get(cacheKey);
		if (cached) return cached;
		let [row] = await tx
			.select({ id: store.id, settlementCode: store.settlementCode })
			.from(store)
			.where(
				and(eq(store.chainId, chainId), eq(store.externalKey, o.storeKey)),
			);
		if (!row) {
			[row] = await tx
				.insert(store)
				.values({
					chainId,
					name: o.store?.name ?? o.storeKey,
					externalKey: o.storeKey,
					settlementCode: o.store?.settlementCode ?? null,
					city: o.store?.city ?? "",
					address: o.store?.address ?? null,
				})
				.returning({ id: store.id, settlementCode: store.settlementCode });
			if (!row) throw new Error("store insert returned no row");
		}
		const resolved = {
			id: row.id,
			watched:
				row.settlementCode === null || this.watched.has(row.settlementCode),
		};
		this.storeIds.set(cacheKey, resolved);
		return resolved;
	}

	async write(tx: Tx, batch: readonly Observation[]): Promise<void> {
		const resolved: {
			o: Observation;
			chainId: string;
			store: { id: string; watched: boolean } | null;
		}[] = [];
		for (const o of batch) {
			const chainId = await this.chainFor(tx, o);
			resolved.push({ o, chainId, store: await this.storeFor(tx, chainId, o) });
		}

		// Products: one lookup per Chain for the batch's codes.
		const productIds = new Map<string, string>();
		const byChain = new Map<string, Observation[]>();
		for (const r of resolved) {
			const list = byChain.get(r.chainId) ?? [];
			list.push(r.o);
			byChain.set(r.chainId, list);
		}
		for (const [chainId, list] of byChain) {
			const codes = [...new Set(list.map((o) => o.product.code))];
			const existing = new Map<string, typeof product.$inferSelect>();
			// The Source that first saw each Product: only it renames the
			// Product or supersedes it on a new size. Another Source with the
			// same code (eBag, Glovo or lidl.bg beside the gov file) only fills
			// what is missing, so names do not flip between Sources.
			const origin = new Map<string, string | null>();
			for (let i = 0; i < codes.length; i += 1000) {
				const rows = await tx
					.select({ p: product, originSourceId: run.sourceId })
					.from(product)
					.leftJoin(run, eq(run.id, product.firstSeenRunId))
					.where(
						and(
							eq(product.chainId, chainId),
							inArray(product.code, codes.slice(i, i + 1000)),
							isNull(product.supersededBy),
						),
					);
				for (const row of rows) {
					existing.set(row.p.code, row.p);
					origin.set(row.p.code, row.originSourceId);
				}
			}
			const latest = new Map<string, Observation>();
			for (const o of list) latest.set(o.product.code, o);
			for (const [code, o] of latest) {
				const size = sizeOfObservation(o);
				const fields = {
					name: o.product.name,
					brand: o.product.brand ?? null,
					sizeQuantity: size?.quantity ?? null,
					sizeUnit: size?.unit ?? null,
					packCount: size?.packCount ?? 1,
					ean: o.product.ean ?? null,
					imageUrl: photoUrl(o.product.imageUrl),
					raw: o.product.raw,
				};
				const row = existing.get(code);
				if (!row) {
					const [created] = await tx
						.insert(product)
						.values({
							chainId,
							code,
							...fields,
							imageSourceId: fields.imageUrl === null ? null : this.src.id,
							...(size ? { sourceSize: size } : {}),
							productTypeId: o.typeHint?.productTypeId ?? null,
							typeSource: o.typeHint?.fixed ? "rule" : null,
							firstSeenRunId: this.interval.runId,
						})
						.returning({ id: product.id });
					if (!created) throw new Error("product insert returned no row");
					productIds.set(`${chainId}|${code}`, created.id);
					this.productsNew += 1;
					this.newProductChains.add(chainId);
					continue;
				}
				const ownSource = (origin.get(code) ?? this.src.id) === this.src.id;
				const before = sourceSizeOf(row);
				if (ownSource && size && before && !sameSize(size, before)) {
					const id = await supersedeProduct(tx, this.interval, row, {
						...fields,
						brand: fields.brand ?? row.brand,
						imageUrl: fields.imageUrl ?? row.imageUrl,
						imageSourceId:
							fields.imageUrl === null ? row.imageSourceId : this.src.id,
						sourceSize: size,
					});
					productIds.set(`${chainId}|${code}`, id);
					this.productsNew += 1;
					this.newProductChains.add(chainId);
					continue;
				}
				productIds.set(`${chainId}|${code}`, row.id);
				const hinted = typeFromHint(o, row);
				// product.photo: the origin Source, or the Source that gave the
				// photo, replaces it; another Source only fills a missing one, so
				// a photo a non-origin Source gave can change when its address
				// does. No photo keeps the old one.
				const newPhoto =
					fields.imageUrl !== null &&
					fields.imageUrl !== row.imageUrl &&
					(ownSource ||
						row.imageUrl === null ||
						row.imageSourceId === this.src.id);
				const newSourceSize =
					ownSource && size && !(before && sameSize(size, before));
				const changed =
					newSourceSize ||
					(ownSource &&
						(row.name !== fields.name ||
							JSON.stringify(row.raw) !== JSON.stringify(fields.raw))) ||
					(row.ean === null && fields.ean !== null) ||
					newPhoto ||
					(row.sizeQuantity === null && size !== null) ||
					hinted !== null;
				if (changed)
					await tx
						.update(product)
						.set({
							...(ownSource ? { name: fields.name, raw: fields.raw } : {}),
							...(newSourceSize ? { sourceSize: size } : {}),
							...(hinted ?? {}),
							...(newPhoto
								? { imageUrl: fields.imageUrl, imageSourceId: this.src.id }
								: {}),
							...(row.ean === null && fields.ean !== null
								? { ean: fields.ean }
								: {}),
							...(row.sizeQuantity === null && size !== null
								? {
										sizeQuantity: size.quantity,
										sizeUnit: size.unit,
										packCount: size.packCount,
									}
								: {}),
						})
						.where(eq(product.id, row.id));
			}
		}

		const prices: PriceObservation[] = [];
		for (const r of resolved) {
			if (r.store && !r.store.watched) continue;
			const productId = productIds.get(`${r.chainId}|${r.o.product.code}`);
			if (!productId) continue;
			prices.push({
				productId,
				storeId: r.store?.id ?? null,
				kind: r.o.kind,
				amountMinor: r.o.amountMinor,
				validFrom: r.o.validFrom ?? null,
				validTo: r.o.validTo ?? null,
				mayIncludeCard: r.o.mayIncludeCard ?? false,
			});
		}
		this.pricesSeen += prices.length;
		this.pricesChanged += await applyPrices(
			tx,
			this.interval,
			prices,
			this.seen,
		);
	}
}

/**
 * The type a hint gives a Product already stored, or null for no change. A
 * fixed hint (the gov category) types it unless a Shopper chose its type
 * (type.correction-sticks), so a Product first seen online gets the gov
 * file's type too; any other hint only types a Product that has none.
 */
function typeFromHint(
	o: Observation,
	row: typeof product.$inferSelect,
): Pick<typeof product.$inferInsert, "productTypeId" | "typeSource"> | null {
	const hint = o.typeHint;
	if (!hint || row.typeSource === "shopper") return null;
	if (hint.fixed) {
		if (row.productTypeId === hint.productTypeId && row.typeSource === "rule")
			return null;
		return { productTypeId: hint.productTypeId, typeSource: "rule" };
	}
	if (row.productTypeId !== null) return null;
	return { productTypeId: hint.productTypeId, typeSource: null };
}

function sizeOfObservation(o: Observation): Size | null {
	return (
		(o.product.sizeText ? parseSize(o.product.sizeText) : null) ??
		parseSize(o.product.name)
	);
}

function sameSize(a: Size, b: Size): boolean {
	return (
		a.unit === b.unit && a.quantity * a.packCount === b.quantity * b.packCount
	);
}

/**
 * The size the origin Source gave last time. A row stored before
 * `source_size` existed falls back to its `size_*` only while no Claude
 * answer can have rewritten them.
 */
function sourceSizeOf(row: typeof product.$inferSelect): Size | null {
	if (row.sourceSize) return row.sourceSize;
	if (row.typeAssignedAt !== null || row.typeSource === "shopper") return null;
	if (row.sizeQuantity === null || row.sizeUnit === null) return null;
	return {
		quantity: Number(row.sizeQuantity),
		unit: row.sizeUnit,
		packCount: row.packCount,
	};
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Why an observation cannot be written, or null when it can. */
function invalid(o: Observation): string | null {
	if (!o.product.code.trim()) return "no product code";
	if (!o.product.name.trim()) return "no product name";
	if (!Number.isInteger(o.amountMinor) || o.amountMinor <= 0)
		return `bad amount ${o.amountMinor}`;
	if (o.validFrom !== undefined && !ISO.test(o.validFrom))
		return `bad valid_from ${o.validFrom}`;
	if (o.validTo !== undefined && !ISO.test(o.validTo))
		return `bad valid_to ${o.validTo}`;
	return null;
}

/** Runs `adapter` once for its Source and returns the finished Run. */
export async function runSource(opts: RunSourceOptions): Promise<Run> {
	const { db, adapter } = opts;
	const [src] = await db
		.select()
		.from(source)
		.where(eq(source.slug, adapter.slug));
	if (!src) throw new Error(`no Source row for "${adapter.slug}"`);
	const [home] = await db
		.select()
		.from(country)
		.where(eq(country.code, src.countryCode));
	const forDate =
		opts.forDate ??
		addDays(todayIn(home?.timeZone ?? "UTC"), -(adapter.lagDays ?? 0));
	const [latestOk] = await db
		.select({ forDate: max(run.forDate) })
		.from(run)
		.where(and(eq(run.sourceId, src.id), eq(run.outcome, "ok")));
	const runId = await startRun(db, src, forDate);
	const interval: IntervalRun = {
		sourceId: src.id,
		runId,
		forDate,
		coverage: src.coverage,
		latestOkForDate: latestOk?.forDate ?? null,
	};
	const watched = new Set(
		(await db.select().from(watchedSettlement)).map((w) => w.settlementCode),
	);
	const writer = new Writer(src, interval, watched);
	const archive = opts.archive ?? createArchive();
	const controller = new AbortController();
	const signal = opts.signal
		? AbortSignal.any([opts.signal, controller.signal])
		: controller.signal;
	const batchSize = opts.batchSize ?? BATCH_SIZE;
	let http: ReturnType<typeof createSourceHttp> | null = null;
	let close = async () => {};
	let buffer: Observation[] = [];
	let failure: unknown = null;

	try {
		const settings = adapter.settings.safeParse(src.settings);
		if (!settings.success)
			throw new Error(`settings_invalid: ${settings.error.message}`);
		const opened = await openTransport({
			source: src,
			adapter,
			routes: opts.routes,
			mode: opts.mode,
			signal,
		});
		close = opened.close;
		http = createSourceHttp({
			transport: opened.transport,
			maxRequests: src.maxRequests,
			requestDelayMs: opts.mode.kind === "fixtures" ? 0 : src.requestDelayMs,
			signal,
			...(opts.sleep ? { sleep: opts.sleep } : {}),
		});
		const types =
			opts.activeTypes ?? (await loadActiveTypes(db, src.countryCode));
		for await (const o of adapter.collect({
			http,
			settings: settings.data,
			forDate,
			activeTypes: types,
			archive,
			signal,
			skip: () => {
				writer.skipped += 1;
			},
			db,
			runId,
			egress: src.egress,
			claude: opts.claude ?? createClaudeClient(),
		})) {
			if (invalid(o) !== null) {
				writer.skipped += 1;
				continue;
			}
			buffer.push(o);
			if (buffer.length >= batchSize) {
				const batch = buffer;
				buffer = [];
				await db.transaction((tx) => writer.write(tx, batch));
			}
		}
	} catch (err) {
		failure = err;
	} finally {
		controller.abort();
		await close().catch((err: unknown) =>
			log.warning("transport close failed", { error: message(err) }),
		);
	}

	if (
		failure !== null &&
		!(failure instanceof SourceBlocked || failure instanceof BudgetExhausted)
	)
		log.warning("source run stopped", {
			source: src.slug,
			reason: endingFor(failure, 0).stopReason ?? "",
		});

	const stats = http?.stats() ?? { requestsByStatus: {} };
	try {
		return await db.transaction(async (tx) => {
			if (buffer.length > 0) await writer.write(tx, buffer);
			const end = finalEnding(failure, writer.pricesSeen);
			if (end.complete && src.coverage === "snapshot" && end.outcome === "ok")
				await closeMissing(tx, interval, writer.seen);
			const [finished] = await tx
				.update(run)
				.set({
					outcome: end.outcome,
					finishedAt: new Date(),
					pricesSeen: writer.pricesSeen,
					pricesChanged: writer.pricesChanged,
					productsNew: writer.productsNew,
					itemsSkipped: writer.skipped,
					requestsByStatus: stats.requestsByStatus,
					stopStatus: end.stopStatus,
					stopReason: end.stopReason,
					archiveKey: archive.lastKey(),
				})
				.where(eq(run.id, runId))
				.returning();
			if (!finished) throw new Error("run update returned no row");
			await realtime.publishInTx(tx, null, {
				type: "invalidate",
				keys: [priceKeys.all, sourceKeys.all],
				source: null,
			});
			return finished;
		});
	} catch (err) {
		log.exception("source run could not be written", err);
		const [finished] = await db
			.update(run)
			.set({
				outcome: "failed",
				finishedAt: new Date(),
				requestsByStatus: stats.requestsByStatus,
				stopReason: `error: ${message(err)}`.slice(0, 500),
			})
			.where(eq(run.id, runId))
			.returning();
		if (!finished) throw err;
		return finished;
	} finally {
		if (writer.newProductChains.size > 0 && opts.onNewProducts)
			await opts
				.onNewProducts([...writer.newProductChains])
				.catch((err: unknown) =>
					log.warning("types.assign not queued", { error: message(err) }),
				);
	}
}

/** The ending once the prices are counted: `ok` needs at least one Price. */
function finalEnding(failure: unknown, pricesSeen: number): Ending {
	if (failure !== null) return endingFor(failure, pricesSeen);
	return {
		outcome: pricesSeen > 0 ? "ok" : "empty",
		stopStatus: null,
		stopReason: null,
		complete: true,
	};
}
