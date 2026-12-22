/**
 * A View to SQL for `prices`, `groups` and `pivot` (research R4): one query
 * each, over one base of Price rows with their Chain, Store, Product, type,
 * Category and Source. `when: "current"` works out 001's `price_status` for
 * today in each Country (open, valid Prices, each flagged stale or fresh);
 * a date range selects every Price interval that overlaps it. Text matching
 * uses the ICU collation, since the shared cluster's C locale does not
 * lower-case Cyrillic (research R8).
 */
import { createHash } from "node:crypto";
import { type SQL, sql } from "drizzle-orm";

import {
	type Field,
	type FilterKey,
	manyCountries,
	type SortItem,
	stableJson,
	type View,
} from "#/lib/view";
import { ViewError } from "./errors.server";

/** Today in each Country's time zone: what "current" and "stale" mean. */
export interface Today {
	GB: string;
	BG: string;
}

const ICU = sql.raw(`COLLATE "und-x-icu"`);

const list = (values: readonly string[], cast = "") =>
	sql.join(
		values.map((v) => sql`${v}${sql.raw(cast)}`),
		sql`, `,
	);

/** `%`, `_` and `\\` match themselves in a LIKE pattern. */
export function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const staleExpr = sql`(p.seen_to is null and not coalesce(st.fresh, false))`;

/** Minor units per kg, L or piece; null when the Product has no size. */
const unitPriceExpr = sql`(case when pr.size_quantity > 0 and pr.size_unit is not null then round(
	p.amount_minor::numeric * case when pr.size_unit = 'piece' then 1 else 1000 end
		/ (pr.size_quantity * pr.pack_count), 2) end)`;

/** The same in float8, for comparisons only: numeric division is slow on 100,000 rows. */
const unitFloatExpr = sql`(case when pr.size_quantity > 0 and pr.size_unit is not null then
	p.amount_minor::float8 * case when pr.size_unit = 'piece' then 1 else 1000 end
		/ (pr.size_quantity::float8 * pr.pack_count) end)`;

/** A suspect Price: over 10 times off its Product type's median (explore.suspect-prices). */
export const SUSPECT_FACTOR = 10;
const suspectExpr = sql`coalesce(u.unit > ${SUSPECT_FACTOR} * tm.median
	or u.unit * ${SUSPECT_FACTOR} < tm.median, false)`;

/** The filters of a View, in the order `emptiedBy` tries them (research R4). */
export function filtersOf(view: View): Array<[FilterKey, SQL]> {
	const out: Array<[FilterKey, SQL]> = [];
	if (view.countries)
		out.push(["countries", sql`c.country_code in (${list(view.countries)})`]);
	if (view.when === "current")
		out.push(["when", sql`(st.price_id is not null and st.valid)`]);
	else
		out.push([
			"when",
			sql`(p.seen_from <= ${view.when.to}::date and (p.seen_to is null or p.seen_to >= ${view.when.from}::date))`,
		]);
	if (view.chains)
		out.push([
			"chains",
			sql`(lower(c.country_code) || '-' || c.slug) in (${list(view.chains)})`,
		]);
	if (view.stores)
		out.push([
			"stores",
			sql`(p.store_id in (${list(view.stores, "::uuid")}) or (p.store_id is null and pr.chain_id in (select chain_id from store where id in (${list(view.stores, "::uuid")}))))`,
		]);
	if (view.categories)
		out.push(["categories", sql`k.slug in (${list(view.categories)})`]);
	if (view.types) out.push(["types", sql`pt.slug in (${list(view.types)})`]);
	if (view.brands)
		out.push([
			"brands",
			sql`lower(pr.brand ${ICU}) in (${sql.join(
				view.brands.map((b) => sql`lower(${b} ${ICU})`),
				sql`, `,
			)})`,
		]);
	if (view.kinds)
		out.push(["kinds", sql`p.kind::text in (${list(view.kinds)})`]);
	if (view.sources)
		out.push(["sources", sql`src.slug in (${list(view.sources)})`]);
	if (view.sourceKinds)
		out.push([
			"sourceKinds",
			sql`src.kind::text in (${list(view.sourceKinds)})`,
		]);
	if (view.q) {
		const needle = sql`'%' || lower(${escapeLike(view.q)} ${ICU}) || '%'`;
		out.push([
			"q",
			sql`(lower(pr.name ${ICU}) like ${needle} or lower(coalesce(pr.brand, '') ${ICU}) like ${needle} or lower(coalesce(pt.name_en, '') ${ICU}) like ${needle} or lower(coalesce(pt.name_bg, '') ${ICU}) like ${needle})`,
		]);
	}
	if (view.stale === "exclude") out.push(["stale", sql`not ${staleExpr}`]);
	if (view.stale === "only") out.push(["stale", staleExpr]);
	if (view.suspect === "exclude")
		out.push(["suspect", sql`not ${suspectExpr}`]);
	if (view.suspect === "only") out.push(["suspect", suspectExpr]);
	return out;
}

function whereOf(filters: ReadonlyArray<[FilterKey, SQL]>): SQL {
	if (filters.length === 0) return sql`true`;
	return sql.join(
		filters.map(([, f]) => f),
		sql` and `,
	);
}

/** The latest ok Run day of each Source: a snapshot Source's last sighting. */
function lastOkCte(): SQL {
	return sql`lo as (
		select r.source_id, max(r.for_date) as for_date
		from run r where r.outcome = 'ok' group by r.source_id
	)`;
}

/**
 * The freshness of each selected Price as of today in its Source's Country,
 * worked out per row: 001's `price_status` written inline, so a View reads
 * the status of its own rows and not of every open Price twice
 * (outcome.explore-fast). `st` is null for a closed Price or one first seen
 * after today, as a left join on `price_status` would be. A test checks
 * that both give the same flags.
 */
function statusJoin(today: Today): SQL {
	const day = sql`(case src.country_code when 'GB' then ${today.GB}::date else ${today.BG}::date end)`;
	const sighting = sql`(case when src.coverage = 'partial' then coalesce(p.last_seen_on, p.seen_from) else lo.for_date end)`;
	return sql`left join lo on lo.source_id = p.source_id
	left join lateral (
		select p.id as price_id, ${sighting} as last_sighting,
			case
				when src.kind = 'leaflet' and p.valid_to is not null then ${day} <= p.valid_to
				else ${sighting} is not null and ${day} - ${sighting} <= src.freshness_days
			end as fresh,
			(p.valid_from is null or p.valid_from <= ${day})
				and (p.valid_to is null or ${day} <= p.valid_to) as valid
		where p.seen_to is null and p.seen_from <= ${day}
	) st on true`;
}

/** The filters that pick whole Product types and Countries, so they narrow `tm` too. */
const TYPE_SCOPE: ReadonlySet<FilterKey> = new Set([
	"countries",
	"categories",
	"types",
]);

/**
 * The median unit price of each Product type per Country and unit, over its
 * open Prices whatever the View's other filters, so a Price is suspect or
 * not in every View (explore.suspect-prices). Types with fewer than 3 open
 * Prices have no median and flag nothing.
 */
function medianCte(filters: ReadonlyArray<[FilterKey, SQL]>): SQL {
	return sql`tm as (
		select pr.product_type_id, c.country_code, pr.size_unit,
			percentile_cont(0.5) within group (order by ${unitFloatExpr}) as median
		from price p
		join product pr on pr.id = p.product_id
		join chain c on c.id = pr.chain_id
		join product_type pt on pt.id = pr.product_type_id
		join category k on k.id = pt.category_id
		where p.seen_to is null and pr.size_quantity > 0 and pr.size_unit is not null
			and ${whereOf(filters.filter(([key]) => TYPE_SCOPE.has(key)))}
		group by pr.product_type_id, c.country_code, pr.size_unit
		having count(*) >= 3
	)`;
}

function fromOf(today: Today): SQL {
	return sql`price p
	join product pr on pr.id = p.product_id
	join chain c on c.id = pr.chain_id
	join country co on co.code = c.country_code
	join source src on src.id = p.source_id
	left join store s on s.id = p.store_id
	left join product_type pt on pt.id = pr.product_type_id
	left join category k on k.id = pt.category_id
	left join tm on tm.product_type_id = pr.product_type_id
		and tm.country_code = c.country_code and tm.size_unit = pr.size_unit
	cross join lateral (select ${unitFloatExpr} as unit) u
	${statusJoin(today)}`;
}

/** `with lo, tm, b`: the filtered Price rows every answer reads. */
function baseCte(today: Today, filters: ReadonlyArray<[FilterKey, SQL]>): SQL {
	return sql`with ${lastOkCte()}, ${medianCte(filters)}, b as (
		select p.id as price_id, c.country_code as country, co.currency,
			lower(c.country_code) || '-' || c.slug as chain, c.name as chain_name,
			p.store_id, s.name as store_name,
			k.slug as category, k.name_en as category_name, k.name_bg as category_name_bg,
			k.sort_order as category_order,
			pt.slug as type, pt.name_en as type_name, pt.name_bg as type_name_bg,
			pr.id as product_id, pr.name as product_name, pr.brand, pr.image_url,
			pr.size_quantity, pr.size_unit::text as size_unit, pr.pack_count,
			p.kind::text as kind, p.amount_minor,
			${unitPriceExpr} as unit_price, u.unit as unit_f,
			case pr.size_unit when 'g' then 'kg' when 'ml' then 'L' when 'piece' then 'piece' end as unit,
			src.slug as source, src.kind::text as source_kind, p.may_include_card,
			p.seen_from, p.seen_to,
			case when p.seen_to is not null then p.seen_to else st.last_sighting end as last_seen,
			${staleExpr} as stale, ${suspectExpr} as suspect
		from ${fromOf(today)}
		where ${whereOf(filters)}
	)`;
}

/**
 * The Chains of a Country whose open, valid, typed Prices are all stale on
 * a day, with the last day any was seen: the Price index leaves them out,
 * so the grid names them (index.per-chain-per-category).
 */
export function staleChainsSql(country: "GB" | "BG", day: string): SQL {
	const today: Today = { GB: day, BG: day };
	return sql`with ${lastOkCte()}
		select lower(c.country_code) || '-' || c.slug as chain, c.name as chain_name,
			max(st.last_sighting) as last_seen
		from price p
		join product pr on pr.id = p.product_id
		join chain c on c.id = pr.chain_id
		join source src on src.id = p.source_id
		${statusJoin(today)}
		where c.country_code = ${country} and src.country_code = ${country}
			and pr.product_type_id is not null and st.valid
		group by c.country_code, c.slug, c.name
		having not bool_or(st.fresh)
		order by c.name`;
}

/** How many Prices match the first `n` filters, for `emptiedBy`. */
export function countSql(
	today: Today,
	filters: ReadonlyArray<[FilterKey, SQL]>,
): SQL {
	return sql`with ${lastOkCte()}, ${medianCte(filters)} select count(*)::int as n from ${fromOf(today)} where ${whereOf(filters)}`;
}

type SqlType = "numeric" | "int" | "text" | "date";

interface SortExpr {
	expr: SQL;
	type: SqlType;
}

/**
 * A Field's group key and label over the base `b`, with the label in
 * Bulgarian. Only Categories and Product types have their own Bulgarian
 * names; the page words the rest (kinds, Chain-wide) from the key.
 */
export const FIELD_SQL: Record<Field, { key: SQL; label: SQL; labelBg: SQL }> =
	{
		country: {
			key: sql`b.country`,
			label: sql`min(b.country)`,
			labelBg: sql`min(b.country)`,
		},
		chain: {
			key: sql`b.chain`,
			label: sql`min(b.chain_name)`,
			labelBg: sql`min(b.chain_name)`,
		},
		store: {
			key: sql`b.store_id::text`,
			label: sql`coalesce(min(b.store_name), 'Chain-wide')`,
			labelBg: sql`coalesce(min(b.store_name), 'За цялата верига')`,
		},
		category: {
			key: sql`b.category`,
			label: sql`coalesce(min(b.category_name), 'No Category')`,
			labelBg: sql`coalesce(min(b.category_name_bg), 'Без категория')`,
		},
		type: {
			key: sql`b.type`,
			label: sql`coalesce(min(b.type_name), 'No Product type')`,
			labelBg: sql`coalesce(min(b.type_name_bg), 'Без вид продукт')`,
		},
		product: {
			key: sql`b.product_id::text`,
			label: sql`min(b.product_name)`,
			labelBg: sql`min(b.product_name)`,
		},
		brand: {
			key: sql`b.brand`,
			label: sql`coalesce(min(b.brand), 'No brand')`,
			labelBg: sql`coalesce(min(b.brand), 'Без марка')`,
		},
		kind: {
			key: sql`b.kind`,
			label: sql`min(b.kind)`,
			labelBg: sql`min(b.kind)`,
		},
		source: {
			key: sql`b.source`,
			label: sql`min(b.source)`,
			labelBg: sql`min(b.source)`,
		},
		sourceKind: {
			key: sql`b.source_kind`,
			label: sql`min(b.source_kind)`,
			labelBg: sql`min(b.source_kind)`,
		},
	};

/** A Price row's sort expression; nulls sort last with numbers, first with text. */
function priceSort(by: SortItem["by"], dir: SortItem["dir"]): SortExpr {
	const big = dir === "asc" ? "1e15" : "-1e15";
	const num = (column: string): SortExpr => ({
		expr: sql.raw(`coalesce(b.${column}, ${big})`),
		type: "numeric",
	});
	const text = (column: string): SortExpr => ({
		expr: sql.raw(`coalesce(b.${column}, '')`),
		type: "text",
	});
	switch (by) {
		case "unitPrice":
			return num("unit_price");
		case "amount":
			return num("amount_minor");
		case "seenFrom":
			return { expr: sql`b.seen_from`, type: "date" };
		case "lastSeen":
			return { expr: sql`coalesce(b.last_seen, b.seen_from)`, type: "date" };
		case "category":
			return num("category_order");
		case "country":
			return text("country");
		case "chain":
			return text("chain_name");
		case "store":
			return text("store_name");
		case "type":
			return text("type_name");
		case "product":
			return text("product_name");
		case "brand":
			return text("brand");
		case "kind":
			return text("kind");
		case "source":
			return text("source");
		case "sourceKind":
			return text("source_kind");
		default:
			throw new ViewError(400, "invalid_view", `prices cannot sort by ${by}`);
	}
}

/** The cursor of a View page: bound to the View, so another View's cursor is refused. */
interface KeysetCursor {
	h: string;
	k: Array<string | number>;
	id: number;
}
interface OffsetCursor {
	h: string;
	o: number;
}

/** A hash of the normalised View without its paging keys. */
export function viewHash(view: View): string {
	const { cursor: _cursor, pageSize: _pageSize, ...rest } = view;
	return createHash("sha256")
		.update(stableJson(rest))
		.digest("hex")
		.slice(0, 16);
}

function encodeCursor(value: KeysetCursor | OffsetCursor): string {
	return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function decodeCursor(view: View): Record<string, unknown> | null {
	if (!view.cursor) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(Buffer.from(view.cursor, "base64url").toString());
	} catch {
		throw new ViewError(400, "bad_cursor", "the cursor is not readable");
	}
	if (
		typeof parsed !== "object" ||
		parsed === null ||
		(parsed as { h?: unknown }).h !== viewHash(view)
	)
		throw new ViewError(
			400,
			"bad_cursor",
			"the cursor belongs to another View",
		);
	return parsed as Record<string, unknown>;
}

export function offsetOf(view: View): number {
	const cursor = decodeCursor(view);
	if (!cursor) return 0;
	const o = cursor.o;
	if (typeof o !== "number" || !Number.isInteger(o) || o < 0)
		throw new ViewError(400, "bad_cursor", "the cursor is not readable");
	return o;
}

export function nextOffsetCursor(view: View, offset: number): string {
	return encodeCursor({ h: viewHash(view), o: offset });
}

function castOf(type: SqlType): string {
	return type === "int" ? "::int" : `::${type}`;
}

/** The keyset predicate after the last row of the previous page. */
function keysetAfter(
	sorts: ReadonlyArray<{ s: SortExpr; dir: "asc" | "desc" }>,
	cursor: KeysetCursor,
): SQL {
	const ors: SQL[] = [];
	for (let i = 0; i <= sorts.length; i++) {
		const ands: SQL[] = [];
		for (let j = 0; j < i; j++) {
			const sj = sorts[j];
			if (!sj) continue;
			ands.push(
				sql`${sj.s.expr} = ${cursor.k[j]}${sql.raw(castOf(sj.s.type))}`,
			);
		}
		const si = sorts[i];
		if (si)
			ands.push(
				sql`${si.s.expr} ${sql.raw(si.dir === "asc" ? ">" : "<")} ${cursor.k[i]}${sql.raw(castOf(si.s.type))}`,
			);
		else ands.push(sql`b.price_id > ${cursor.id}`);
		ors.push(sql`(${sql.join(ands, sql` and `)})`);
	}
	return sql`(${sql.join(ors, sql` or `)})`;
}

function readKeyset(view: View, width: number): KeysetCursor | null {
	const cursor = decodeCursor(view);
	if (!cursor) return null;
	const { k, id } = cursor;
	if (
		!Array.isArray(k) ||
		k.length !== width ||
		!k.every((v) => typeof v === "string" || typeof v === "number") ||
		typeof id !== "number"
	)
		throw new ViewError(400, "bad_cursor", "the cursor is not readable");
	return { h: String(cursor.h), k, id };
}

export interface PricesQuery {
	query: SQL;
	/** The cursor after a raw row, or null at the end. */
	cursorAfter: (row: Record<string, unknown>) => string;
	limit: number;
}

/** `prices`: one row per Price interval, keyset-paged on the sort plus the Price id. */
export function pricesQuery(
	view: View,
	today: Today,
	pageSize = view.pageSize,
): PricesQuery {
	const sorts = (view.sort ?? []).map((item) => ({
		s: priceSort(item.by, item.dir),
		dir: item.dir,
	}));
	const cursor = readKeyset(view, sorts.length);
	const order = sql.join(
		[
			...sorts.map(({ s, dir }) => sql`${s.expr} ${sql.raw(dir)}`),
			sql`b.price_id asc`,
		],
		sql`, `,
	);
	const keys = sorts.map(({ s }, i) => sql`${s.expr} as ${sql.raw(`k${i}`)}`);
	const query = sql`${baseCte(today, filtersOf(view))}
		select b.*${keys.length > 0 ? sql`, ${sql.join(keys, sql`, `)}` : sql``}
		from b
		${cursor ? sql`where ${keysetAfter(sorts, cursor)}` : sql``}
		order by ${order}
		limit ${pageSize + 1}`;
	return {
		query,
		limit: pageSize,
		cursorAfter: (row) =>
			encodeCursor({
				h: viewHash(view),
				k: sorts.map((_, i) => {
					const v = row[`k${i}`];
					if (v instanceof Date) return v.toISOString().slice(0, 10);
					return typeof v === "number" ? v : String(v);
				}),
				id: Number(row.price_id),
			}),
	};
}

/**
 * Over the float8 unit prices, rounded to 2 places by the caller: numeric
 * division and sorting are slow on 100,000 rows (outcome.explore-fast).
 */
const STAT_SQL = {
	count: sql`count(*)::int`,
	min: sql`min(b.unit_f)`,
	median: sql`percentile_cont(0.5) within group (order by b.unit_f)`,
	max: sql`max(b.unit_f)`,
};

/** `groups`: count, min, median and max unit price per group, unit last (explore.group-and-sort). */
export function groupsQuery(view: View, today: Today): SQL {
	const fields = view.groupBy ?? [];
	const keys = fields.map(
		(f, i) => sql`${FIELD_SQL[f].key} as ${sql.raw(`g${i}`)}`,
	);
	const labels = fields.flatMap((f, i) => [
		sql`${FIELD_SQL[f].label} as ${sql.raw(`l${i}`)}`,
		sql`${FIELD_SQL[f].labelBg} as ${sql.raw(`lb${i}`)}`,
	]);
	const sortExpr = (by: SortItem["by"]): SQL => {
		if (by === "count" || by === "min" || by === "median" || by === "max")
			return STAT_SQL[by];
		const i = fields.indexOf(by as Field);
		if (i < 0)
			throw new ViewError(
				400,
				"invalid_view",
				`groups sort by count, min, median, max or a groupBy field, not ${by}`,
			);
		return sql.raw(`l${i}`);
	};
	const order = [
		...(view.sort ?? []).map(
			(s) => sql`${sortExpr(s.by)} ${sql.raw(s.dir)} nulls last`,
		),
		...fields.map((_, i) => sql.raw(`g${i} asc nulls last`)),
		sql`b.unit asc nulls last`,
	];
	return sql`${baseCte(today, filtersOf(view))}
		select ${sql.join([...keys, ...labels], sql`, `)}, b.unit as unit,
			min(b.currency) as currency, ${STAT_SQL.count} as count,
			${STAT_SQL.min} as min_unit, ${STAT_SQL.median} as median_unit, ${STAT_SQL.max} as max_unit
		from b
		group by ${sql.join(
			fields.map((f) => FIELD_SQL[f].key),
			sql`, `,
		)}, b.unit
		order by ${sql.join(order, sql`, `)}
		limit ${view.pageSize + 1} offset ${offsetOf(view)}`;
}

/**
 * The pivot's row fields: its rows field, with `country` first when more
 * than one Country is in scope and neither axis is the Country
 * (explore.no-cross-country-sums).
 */
export function pivotRowFields(view: View): Field[] {
	const pivot = view.pivot;
	if (!pivot) return [];
	return manyCountries(view) &&
		pivot.rows !== "country" &&
		pivot.cols !== "country"
		? ["country", pivot.rows]
		: [pivot.rows];
}

/** `pivot`: one cell per row and column value; a cell with two units has a count and no price. */
export function pivotQuery(view: View, today: Today): SQL {
	const pivot = view.pivot;
	if (!pivot) throw new ViewError(400, "invalid_view", "pivot is missing");
	const rows = pivotRowFields(view);
	const rowKeys = rows.map(
		(f, i) => sql`${FIELD_SQL[f].key} as ${sql.raw(`r${i}`)}`,
	);
	const rowLabels = rows.flatMap((f, i) => [
		sql`${FIELD_SQL[f].label} as ${sql.raw(`rl${i}`)}`,
		sql`${FIELD_SQL[f].labelBg} as ${sql.raw(`rlb${i}`)}`,
	]);
	const col = FIELD_SQL[pivot.cols];
	const sortExpr = (by: SortItem["by"]): SQL => {
		if (by === "value") return STAT_SQL[pivot.value];
		if (by === "count") return STAT_SQL.count;
		const i = rows.indexOf(by as Field);
		if (i >= 0) return sql.raw(`rl${i}`);
		if (by === pivot.cols) return sql.raw("cl");
		throw new ViewError(
			400,
			"invalid_view",
			`pivot sorts by value, count, ${[...rows, pivot.cols].join(", ")}`,
		);
	};
	const order = [
		...(view.sort ?? []).map(
			(s) => sql`${sortExpr(s.by)} ${sql.raw(s.dir)} nulls last`,
		),
		...rows.map((_, i) => sql.raw(`rl${i} asc nulls last`)),
		sql.raw("cl asc nulls last"),
	];
	return sql`${baseCte(today, filtersOf(view))}
		select ${sql.join([...rowKeys, ...rowLabels], sql`, `)},
			${col.key} as c, ${col.label} as cl, ${col.labelBg} as clb,
			${STAT_SQL.count} as count, count(distinct b.unit)::int as units,
			min(b.unit) as unit, min(b.currency) as currency,
			${STAT_SQL[pivot.value]} as value
		from b
		group by ${sql.join(
			rows.map((f) => FIELD_SQL[f].key),
			sql`, `,
		)}, ${col.key}
		order by ${sql.join(order, sql`, `)}
		limit ${view.pageSize + 1} offset ${offsetOf(view)}`;
}
