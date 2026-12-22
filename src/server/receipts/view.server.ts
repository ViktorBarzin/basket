/**
 * What the review page and the Receipt list read (contracts/ui.md
 * `listReceipts`, `getReceipt`): only the Shopper's own Receipts
 * (shopper.own-data), each with its total difference (receipt.total-check).
 */
import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";
import type { ReceiptStatus } from "#/lib/receipt-status";
import { effectiveAmounts, totalDifference } from "#/lib/receipt-total";
import {
	chain,
	product,
	productType,
	type ReceiptLine,
	receipt,
	receiptLine,
	receiptTile,
	store,
} from "../db/schema.server";
import type { Db } from "../db.server";
import { ownedReceipt } from "./common.server";
import { type Candidate, candidatesByLine } from "./match.server";
import {
	localMinute,
	receiptTimeZone,
	type StoreCandidate,
	storeCandidates,
} from "./store.server";

export interface TypeRef {
	id: string;
	slug: string;
	nameEn: string;
	nameBg: string;
}

export interface LineView {
	id: string;
	position: number;
	name: string;
	quantity: number;
	quantityUnit: "piece" | "kg";
	amountMinor: number;
	/** Item lines: the amount plus the lines that adjust it. */
	effectiveAmountMinor: number | null;
	kind: "item" | "discount" | "deposit";
	adjustsLineId: string | null;
	product: { id: string; name: string; brand: string | null } | null;
	/** The Product's type, else the line's own. */
	productType: TypeRef | null;
	matchSource: "claude" | "shopper" | "none";
	edited: boolean;
	priceId: number | null;
}

export interface ReceiptView {
	id: string;
	status: ReceiptStatus;
	chain: { id: string; name: string; countryCode: string } | null;
	store: {
		id: string;
		name: string;
		address: string | null;
		city: string;
	} | null;
	countryCode: string | null;
	purchasedAt: string | null;
	/** The purchase time as `YYYY-MM-DDTHH:mm` in the Receipt's Country, for the date field. */
	purchasedLocal: string | null;
	totalMinor: number | null;
	currency: string | null;
	receiptNumber: string | null;
	duplicateOf: string | null;
	unreadable: { where: string; reason: string }[];
	readStore: {
		chain: string | null;
		name: string | null;
		address: string | null;
	} | null;
	readError: string | null;
	createdAt: string;
	readAt: string | null;
	confirmedAt: string | null;
	totalDifferenceMinor: number | null;
	tiles: { position: number; bytes: number; url: string }[];
	lines: LineView[];
	storeCandidates: StoreCandidate[];
	/** Item line id to its candidate Products. */
	candidates: Record<string, Candidate[]>;
}

function iso(d: Date | null): string | null {
	return d ? d.toISOString() : null;
}

async function lineViews(
	db: Db,
	receiptId: string,
): Promise<{
	rows: ReceiptLine[];
	views: LineView[];
}> {
	const rows = await db
		.select({ line: receiptLine, product, type: productType })
		.from(receiptLine)
		.leftJoin(product, eq(product.id, receiptLine.productId))
		.leftJoin(productType, eq(productType.id, product.productTypeId))
		.where(eq(receiptLine.receiptId, receiptId))
		.orderBy(asc(receiptLine.position));
	const directIds = rows
		.filter((r) => !r.type && r.line.productTypeId)
		.map((r) => r.line.productTypeId ?? "");
	const direct = new Map(
		directIds.length === 0
			? []
			: (
					await db
						.select()
						.from(productType)
						.where(inArray(productType.id, directIds))
				).map((t) => [t.id, t]),
	);
	const lines = rows.map((r) => r.line);
	const effective = effectiveAmounts(lines);
	const views = rows.map(({ line, product: p, type }): LineView => {
		const t = type ?? direct.get(line.productTypeId ?? "") ?? null;
		return {
			id: line.id,
			position: line.position,
			name: line.name,
			quantity: Number(line.quantity),
			quantityUnit: line.quantityUnit,
			amountMinor: line.amountMinor,
			effectiveAmountMinor: effective.get(line.id) ?? null,
			kind: line.kind,
			adjustsLineId: line.adjustsLineId,
			product: p ? { id: p.id, name: p.name, brand: p.brand } : null,
			productType: t
				? { id: t.id, slug: t.slug, nameEn: t.nameEn, nameBg: t.nameBg }
				: null,
			matchSource: line.matchSource,
			edited: line.edited,
			priceId: line.priceId,
		};
	});
	return { rows: lines, views };
}

export async function getReceiptView(
	db: Db,
	ownerSub: string,
	receiptId: string,
): Promise<ReceiptView> {
	const r = await ownedReceipt(db, ownerSub, receiptId);
	const [chainRow] = r.chainId
		? await db
				.select({
					id: chain.id,
					name: chain.name,
					countryCode: chain.countryCode,
				})
				.from(chain)
				.where(eq(chain.id, r.chainId))
		: [];
	const [storeRow] = r.storeId
		? await db
				.select({
					id: store.id,
					name: store.name,
					address: store.address,
					city: store.city,
				})
				.from(store)
				.where(eq(store.id, r.storeId))
		: [];
	const tiles = await db
		.select({ position: receiptTile.position, bytes: receiptTile.bytes })
		.from(receiptTile)
		.where(eq(receiptTile.receiptId, receiptId))
		.orderBy(asc(receiptTile.position));
	const { rows, views } = await lineViews(db, receiptId);
	const open = r.status === "read" || r.status === "unreadable";
	return {
		id: r.id,
		status: r.status,
		chain: chainRow ?? null,
		store: storeRow ?? null,
		countryCode: r.countryCode,
		purchasedAt: iso(r.purchasedAt),
		purchasedLocal: r.purchasedAt
			? localMinute(r.purchasedAt, await receiptTimeZone(db, r))
			: null,
		totalMinor: r.totalMinor,
		currency: r.currency,
		receiptNumber: r.receiptNumber,
		duplicateOf: r.duplicateOf,
		unreadable: r.unreadable,
		readStore: r.readStore,
		readError: r.readError,
		createdAt: r.createdAt.toISOString(),
		readAt: iso(r.readAt),
		confirmedAt: iso(r.confirmedAt),
		totalDifferenceMinor: totalDifference(r.totalMinor, rows),
		tiles: tiles.map((t) => ({
			...t,
			url: `/api/receipts/${r.id}/tiles/${t.position}`,
		})),
		lines: views,
		storeCandidates:
			open && r.chainId
				? await storeCandidates(db, r.chainId, {
						name: r.readStore?.name ?? null,
						address: r.readStore?.address ?? null,
					})
				: [],
		candidates:
			r.status === "uploading" || r.status === "reading"
				? {}
				: await candidatesByLine(db, r, rows),
	};
}

export interface ReceiptListItem {
	id: string;
	status: ReceiptStatus;
	purchasedAt: string | null;
	chainName: string | null;
	storeName: string | null;
	totalMinor: number | null;
	currency: string | null;
	totalDifferenceMinor: number | null;
	createdAt: string;
}

export const PAGE_SIZE = 30;

/** The Shopper's Receipts, newest first, 30 a page. */
export async function listReceipts(
	db: Db,
	ownerSub: string,
	cursor?: string,
): Promise<{ receipts: ReceiptListItem[]; nextCursor: string | null }> {
	const before = cursor ? new Date(cursor) : null;
	const rows = await db
		.select({
			receipt,
			chainName: chain.name,
			storeName: store.name,
		})
		.from(receipt)
		.leftJoin(chain, eq(chain.id, receipt.chainId))
		.leftJoin(store, eq(store.id, receipt.storeId))
		.where(
			and(
				eq(receipt.ownerSub, ownerSub),
				before && !Number.isNaN(before.getTime())
					? lt(receipt.createdAt, before)
					: undefined,
			),
		)
		.orderBy(desc(receipt.createdAt))
		.limit(PAGE_SIZE + 1);
	const page = rows.slice(0, PAGE_SIZE);
	const ids = page.map((r) => r.receipt.id);
	const lines =
		ids.length === 0
			? []
			: await db
					.select()
					.from(receiptLine)
					.where(inArray(receiptLine.receiptId, ids));
	return {
		receipts: page.map(({ receipt: r, chainName, storeName }) => ({
			id: r.id,
			status: r.status,
			purchasedAt: iso(r.purchasedAt),
			chainName,
			storeName,
			totalMinor: r.totalMinor,
			currency: r.currency,
			totalDifferenceMinor: totalDifference(
				r.totalMinor,
				lines.filter((l) => l.receiptId === r.id),
			),
			createdAt: r.createdAt.toISOString(),
		})),
		nextCursor:
			rows.length > PAGE_SIZE
				? (page[page.length - 1]?.receipt.createdAt.toISOString() ?? null)
				: null,
	};
}
