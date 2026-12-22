/**
 * Builders for the Receipt and Due list tests (002): Stores, Products,
 * Receipts with lines, confirmed Purchases, realtime events, and the fake
 * claude-agent-service answering from `src/server/receipts/fixtures/`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SQL } from "bun";
import { and, eq } from "drizzle-orm";

import { app } from "#/app.config";
import { addDays } from "#/lib/dates";
import {
	chain,
	type LineKind,
	price,
	product,
	productType,
	type QuantityUnit,
	type ReceiptStatus,
	receipt,
	receiptLine,
	type SizeUnit,
	source,
	store,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";

const FIXTURES = resolve(import.meta.dir, "../server/receipts/fixtures");

/** A fixture's text; `{{product:<code>}}` and `{{type:<slug>}}` are replaced from `ids`. */
export function fixture(
	name: string,
	ids: Record<string, string> = {},
): string {
	return readFileSync(resolve(FIXTURES, name), "utf8").replace(
		/\{\{(\w+:[\w-]+)\}\}/g,
		(_, key: string) => ids[key] ?? key,
	);
}

export async function chainId(
	db: Db,
	country: "GB" | "BG",
	slug: string,
): Promise<string> {
	const [row] = await db
		.select({ id: chain.id })
		.from(chain)
		.where(and(eq(chain.countryCode, country), eq(chain.slug, slug)));
	if (!row) throw new Error(`no Chain ${country} ${slug}`);
	return row.id;
}

export async function typeId(db: Db, slug: string): Promise<string> {
	const [row] = await db
		.select({ id: productType.id })
		.from(productType)
		.where(eq(productType.slug, slug));
	if (!row) throw new Error(`no Product type ${slug}`);
	return row.id;
}

export async function makeStore(
	db: Db,
	opts: { chainId: string; name: string; address?: string; city?: string },
): Promise<string> {
	const [row] = await db
		.insert(store)
		.values({
			chainId: opts.chainId,
			name: opts.name,
			address: opts.address ?? null,
			city: opts.city ?? "London",
		})
		.returning({ id: store.id });
	if (!row) throw new Error("store insert returned no row");
	return row.id;
}

export async function makeProduct(
	db: Db,
	opts: {
		chainId: string;
		code: string;
		name: string;
		typeId: string | null;
		size?: [number, SizeUnit, number?];
	},
): Promise<string> {
	const [row] = await db
		.insert(product)
		.values({
			chainId: opts.chainId,
			code: opts.code,
			name: opts.name,
			productTypeId: opts.typeId,
			sizeQuantity: opts.size?.[0] ?? null,
			sizeUnit: opts.size?.[1] ?? null,
			packCount: opts.size?.[2] ?? 1,
		})
		.returning({ id: product.id });
	if (!row) throw new Error("product insert returned no row");
	return row.id;
}

/** An open Price, as a source run would have written it. */
export async function makePrice(
	db: Db,
	opts: {
		productId: string;
		sourceSlug: string;
		amountMinor: number;
		storeId?: string | null;
		seenFrom: string;
		kind?: "shelf" | "promo" | "card";
	},
): Promise<void> {
	const [src] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, opts.sourceSlug));
	if (!src) throw new Error(`no Source ${opts.sourceSlug}`);
	await db.insert(price).values({
		productId: opts.productId,
		storeId: opts.storeId ?? null,
		sourceId: src.id,
		kind: opts.kind ?? "shelf",
		amountMinor: opts.amountMinor,
		seenFrom: opts.seenFrom,
		lastSeenOn: opts.seenFrom,
	});
}

export interface LineSpec {
	name: string;
	amountMinor: number;
	quantity?: number;
	quantityUnit?: QuantityUnit;
	kind?: LineKind;
	/** Index in the spec list of the item it adjusts. */
	adjusts?: number;
	productId?: string | null;
	productTypeId?: string | null;
}

/** A Receipt with its lines, as the read job leaves it (status `read` by default). */
export async function makeReceipt(
	db: Db,
	opts: {
		ownerSub: string;
		storeId?: string | null;
		chainId?: string | null;
		purchasedAt?: Date | null;
		totalMinor?: number | null;
		receiptNumber?: string | null;
		status?: ReceiptStatus;
		countryCode?: string | null;
		fingerprint?: string | null;
		currency?: string | null;
		lines?: LineSpec[];
	},
): Promise<{ receiptId: string; lineIds: string[] }> {
	const [row] = await db
		.insert(receipt)
		.values({
			ownerSub: opts.ownerSub,
			status: opts.status ?? "read",
			storeId: opts.storeId ?? null,
			chainId: opts.chainId ?? null,
			purchasedAt: opts.purchasedAt ?? null,
			totalMinor: opts.totalMinor ?? null,
			receiptNumber: opts.receiptNumber ?? null,
			countryCode: opts.countryCode ?? null,
			fingerprint: opts.fingerprint ?? null,
			currency: opts.currency === undefined ? "GBP" : opts.currency,
		})
		.returning({ id: receipt.id });
	if (!row) throw new Error("receipt insert returned no row");
	const lineIds: string[] = [];
	for (const [position, spec] of (opts.lines ?? []).entries()) {
		const [line] = await db
			.insert(receiptLine)
			.values({
				receiptId: row.id,
				position,
				name: spec.name,
				quantity: spec.quantity ?? 1,
				quantityUnit: spec.quantityUnit ?? "piece",
				amountMinor: spec.amountMinor,
				kind: spec.kind ?? "item",
				adjustsLineId:
					spec.adjusts === undefined ? null : (lineIds[spec.adjusts] ?? null),
				productId: spec.productId ?? null,
				productTypeId: spec.productTypeId ?? null,
				matchSource: spec.productId || spec.productTypeId ? "claude" : "none",
			})
			.returning({ id: receiptLine.id });
		if (!line) throw new Error("receipt_line insert returned no row");
		lineIds.push(line.id);
	}
	return { receiptId: row.id, lineIds };
}

/** Noon in London on `day` (a day in December, so UTC). */
export function noon(day: string): Date {
	return new Date(`${day}T12:00:00Z`);
}

/**
 * Confirmed Purchases straight into the tables, for Due list tests: one
 * confirmed Receipt per day with one item line of the type.
 */
export async function buy(
	db: Db,
	opts: {
		ownerSub: string;
		storeId: string;
		countryCode: "GB" | "BG";
		typeId: string;
		today: string;
		daysAgo: number[];
		amountMinor?: number;
		quantity?: number;
		productId?: string;
	},
): Promise<void> {
	for (const d of opts.daysAgo) {
		const day = addDays(opts.today, -d);
		await makeReceipt(db, {
			ownerSub: opts.ownerSub,
			storeId: opts.storeId,
			purchasedAt: noon(day),
			status: "confirmed",
			countryCode: opts.countryCode,
			fingerprint: crypto.randomUUID(),
			lines: [
				{
					name: "ITEM",
					amountMinor: opts.amountMinor ?? 100,
					quantity: opts.quantity ?? 1,
					productId: opts.productId ?? null,
					productTypeId: opts.productId ? null : opts.typeId,
				},
			],
		});
	}
}

export interface RealtimeEvent {
	to: string | null;
	event: { keys: unknown[] };
}

/** Records every realtime event on the app's channel. */
export async function listenEvents(
	url: string,
): Promise<{ events: RealtimeEvent[]; close(): Promise<void> }> {
	const events: RealtimeEvent[] = [];
	const listen = new SQL({ url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload) as RealtimeEvent),
	);
	return { events, close: () => listen.close() };
}

/** Waits until `check` holds, for events that arrive after COMMIT. */
export async function eventually(
	check: () => boolean,
	timeoutMs = 2000,
): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (check()) return true;
		await Bun.sleep(20);
	}
	return check();
}
