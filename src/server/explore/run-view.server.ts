/**
 * `runView`: the one function that answers a View for the browser
 * (`runViewFn`), `/api/v1/query` and the MCP tools, so all three give the
 * same rows (agent.same-queries, outcome.agent-matches-ui). It normalises
 * the View, runs under a 5 s statement timeout, dispatches by `show`, and
 * names the filter that emptied an empty answer (research R4).
 */
import { sql } from "drizzle-orm";

import { todayIn } from "#/lib/dates";
import {
	columnsFor,
	type GroupRow,
	type PivotCell,
	type PriceRow,
	sizeText,
	type ViewAnswer,
} from "#/lib/explore-rows";
import {
	type CountryCode,
	type FilterKey,
	normaliseView,
	type View,
	type ViewField,
} from "#/lib/view";
import type { Shopper } from "../agent/shopper.server";
import { seedCountries } from "../db/seed-data.server";
import type { Db, Tx } from "../db.server";
import { productPhotos, typePhotos } from "../prices/photos.server";
import { cardsHeldBy } from "./cards.server";
import { isStatementTimeout, ViewError } from "./errors.server";
import { indexRows } from "./index.server";
import {
	countSql,
	filtersOf,
	groupsQuery,
	nextOffsetCursor,
	offsetOf,
	pivotQuery,
	pivotRowFields,
	pricesQuery,
	type Today,
} from "./prices-sql.server";

export const STATEMENT_TIMEOUT_MS = 5000;

export interface RunViewOptions {
	/** Keys the lenient URL parse dropped, echoed in the answer. */
	ignored?: string[];
	timeoutMs?: number;
	now?: Date;
}

export function todayByCountry(now: Date = new Date()): Today {
	const tz = (code: CountryCode) =>
		seedCountries.find((c) => c.code === code)?.timeZone ?? "UTC";
	return { GB: todayIn(tz("GB"), now), BG: todayIn(tz("BG"), now) };
}

type Raw = Record<string, unknown>;

const n = (v: unknown): number | null =>
	v === null || v === undefined ? null : Number(v);
const s = (v: unknown): string | null =>
	v === null || v === undefined ? null : String(v);
const day = (v: unknown): string | null =>
	v === null || v === undefined
		? null
		: v instanceof Date
			? v.toISOString().slice(0, 10)
			: String(v);
const round2 = (v: unknown): number | null => {
	const x = n(v);
	return x === null ? null : Math.round(x * 100) / 100;
};

export function toPriceRow(raw: Raw): PriceRow {
	const sourceKind = String(raw.source_kind) as PriceRow["sourceKind"];
	const kind = String(raw.kind) as PriceRow["kind"];
	return {
		priceId: Number(raw.price_id),
		country: String(raw.country) as CountryCode,
		currency: String(raw.currency) as PriceRow["currency"],
		chain: String(raw.chain),
		chainName: String(raw.chain_name),
		storeId: s(raw.store_id),
		storeName: s(raw.store_name),
		category: s(raw.category),
		type: s(raw.type),
		typeName: s(raw.type_name),
		typeNameBg: s(raw.type_name_bg),
		productId: String(raw.product_id),
		productName: String(raw.product_name),
		brand: s(raw.brand),
		imageUrl: s(raw.image_url),
		sizeLabel: sizeText(
			n(raw.size_quantity),
			s(raw.size_unit),
			n(raw.pack_count) ?? 1,
		),
		kind,
		amountMinor: Number(raw.amount_minor),
		unitPriceMinor: n(raw.unit_price),
		unit: s(raw.unit) as PriceRow["unit"],
		source: String(raw.source),
		sourceKind,
		online: sourceKind === "online",
		mayIncludeCard: Boolean(raw.may_include_card),
		needsCard: kind === "card",
		seenFrom: day(raw.seen_from) ?? "",
		seenTo: day(raw.seen_to),
		lastSeen: day(raw.last_seen),
		stale: Boolean(raw.stale),
		suspect: Boolean(raw.suspect),
	};
}

function toGroupRow(raw: Raw, view: View): GroupRow {
	const key: Record<string, string | null> = {};
	const label: Record<string, string> = {};
	const labelBg: Record<string, string> = {};
	(view.groupBy ?? []).forEach((field, i) => {
		key[field] = s(raw[`g${i}`]);
		label[field] = s(raw[`l${i}`]) ?? "";
		labelBg[field] = s(raw[`lb${i}`]) ?? "";
	});
	const unit = s(raw.unit) as GroupRow["unit"];
	key.unit = unit;
	label.unit = unit ?? "no size";
	labelBg.unit = unit ?? "без размер";
	return {
		key,
		label,
		labelBg,
		count: Number(raw.count),
		minUnit: round2(raw.min_unit),
		medianUnit: round2(raw.median_unit),
		maxUnit: round2(raw.max_unit),
		unit,
		currency: String(raw.currency) as GroupRow["currency"],
		imageUrl: null,
	};
}

function toPivotCell(raw: Raw, view: View): PivotCell {
	const rows = pivotRowFields(view);
	const row: Record<string, string | null> = {};
	const labels: string[] = [];
	const labelsBg: string[] = [];
	rows.forEach((field, i) => {
		row[field] = s(raw[`r${i}`]);
		labels.push(s(raw[`rl${i}`]) ?? "");
		labelsBg.push(s(raw[`rlb${i}`]) ?? "");
	});
	const mixed = Number(raw.units) > 1;
	const value =
		view.pivot?.value === "count"
			? Number(raw.count)
			: mixed
				? null
				: round2(raw.value);
	return {
		row,
		col: s(raw.c),
		rowLabel: labels.join(" / "),
		rowLabelBg: labelsBg.join(" / "),
		colLabel: s(raw.cl) ?? "",
		colLabelBg: s(raw.clb) ?? "",
		value,
		count: Number(raw.count),
		unit: mixed ? null : (s(raw.unit) as PivotCell["unit"]),
		mixedUnits: mixed,
		currency: String(raw.currency) as PivotCell["currency"],
		imageUrl: null,
	};
}

const COUNTRY_OF: Record<GroupRow["currency"], CountryCode> = {
	GBP: "GB",
	EUR: "BG",
};

/**
 * explore.photos: a photo per group or pivot row grouped by Product (the
 * Product's own) or else by Product type (the type's, in the row's Country).
 * Two lookups for the whole page, never one per row.
 */
async function withPhotos<Row extends GroupRow | PivotCell>(
	tx: Tx,
	rows: Row[],
	fields: readonly ViewField[],
): Promise<Row[]> {
	const keysOf = (row: Row) => ("row" in row ? row.row : row.key);
	if (fields.includes("product")) {
		const ids = [
			...new Set(
				rows.flatMap((r) => {
					const id = keysOf(r).product;
					return id ? [id] : [];
				}),
			),
		];
		const photos = await productPhotos(tx, ids);
		return rows.map((r) => {
			const id = keysOf(r).product;
			return { ...r, imageUrl: (id && photos.get(id)) || null };
		});
	}
	if (!fields.includes("type")) return rows;
	const byCountry = new Map<CountryCode, Map<string, string>>();
	for (const country of ["GB", "BG"] as const) {
		const slugs = [
			...new Set(
				rows.flatMap((r) => {
					const slug = keysOf(r).type;
					return slug && COUNTRY_OF[r.currency] === country ? [slug] : [];
				}),
			),
		];
		const photos = await typePhotos(tx, { country, slugs });
		byCountry.set(country, new Map(photos.map((p) => [p.slug, p.imageUrl])));
	}
	return rows.map((r) => {
		const slug = keysOf(r).type;
		const photo = slug
			? byCountry.get(COUNTRY_OF[r.currency])?.get(slug)
			: undefined;
		return { ...r, imageUrl: photo ?? null };
	});
}

/** The first filter that takes the count to zero, tried in the fixed order. */
async function emptiedBy(
	tx: Tx,
	view: View,
	today: Today,
): Promise<FilterKey | null> {
	const filters = filtersOf(view);
	for (let i = 1; i <= filters.length; i++) {
		const [row] = (await tx.execute(
			countSql(today, filters.slice(0, i)),
		)) as unknown as Array<{ n: number }>;
		if (Number(row?.n ?? 0) === 0) return filters[i - 1]?.[0] ?? null;
	}
	return null;
}

async function answer(
	tx: Tx,
	view: View,
	today: Today,
	cardsHeld: string[],
): Promise<Pick<ViewAnswer, "rows" | "nextCursor" | "emptiedBy">> {
	switch (view.show) {
		case "index": {
			const country = view.countries?.[0] ?? "GB";
			const offset = offsetOf(view);
			const { rows, emptiedBy } = await indexRows(tx, view, {
				day: view.day ?? today[country],
				cardsHeld,
			});
			const page = rows.slice(offset, offset + view.pageSize);
			return {
				rows: page,
				nextCursor:
					offset + view.pageSize < rows.length
						? nextOffsetCursor(view, offset + view.pageSize)
						: null,
				emptiedBy,
			};
		}
		case "prices": {
			const q = pricesQuery(view, today);
			const raw = (await tx.execute(q.query)) as unknown as Raw[];
			const page = raw.slice(0, q.limit);
			const last = page.at(-1);
			return {
				rows: page.map(toPriceRow),
				nextCursor: raw.length > q.limit && last ? q.cursorAfter(last) : null,
				emptiedBy:
					page.length === 0 && !view.cursor
						? await emptiedBy(tx, view, today)
						: null,
			};
		}
		case "groups":
		case "pivot": {
			const offset = offsetOf(view);
			const raw = (await tx.execute(
				view.show === "groups"
					? groupsQuery(view, today)
					: pivotQuery(view, today),
			)) as unknown as Raw[];
			const page = raw.slice(0, view.pageSize);
			return {
				rows:
					view.show === "groups"
						? await withPhotos(
								tx,
								page.map((r) => toGroupRow(r, view)),
								view.groupBy ?? [],
							)
						: await withPhotos(
								tx,
								page.map((r) => toPivotCell(r, view)),
								pivotRowFields(view),
							),
				nextCursor:
					raw.length > view.pageSize
						? nextOffsetCursor(view, offset + view.pageSize)
						: null,
				emptiedBy:
					page.length === 0 && offset === 0
						? await emptiedBy(tx, view, today)
						: null,
			};
		}
	}
}

export async function runView(
	db: Db,
	shopper: Shopper,
	input: View,
	opts: RunViewOptions = {},
): Promise<ViewAnswer> {
	const view = normaliseView(input);
	const now = opts.now ?? new Date();
	const today = todayByCountry(now);
	const timeout = Math.max(
		1,
		Math.round(opts.timeoutMs ?? STATEMENT_TIMEOUT_MS),
	);
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql.raw(`set local statement_timeout = ${timeout}`));
			const cardsHeld = shopper.ownData
				? await cardsHeldBy(tx, shopper.sub)
				: [];
			const result = await answer(tx, view, today, cardsHeld);
			return {
				view,
				show: view.show,
				columns: columnsFor(view.show, {
					...(view.groupBy ? { groupBy: view.groupBy } : {}),
					pivotRows: pivotRowFields(view),
				}),
				...result,
				cardsHeld,
				ignored: opts.ignored ?? [],
				asOf: now.toISOString(),
			};
		});
	} catch (err) {
		if (isStatementTimeout(err))
			throw new ViewError(
				422,
				"view_too_large",
				"The View took too long. Narrow it: fewer Countries, Chains or days, or a Category.",
			);
		throw err;
	}
}
