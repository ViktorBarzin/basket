/**
 * The Price index grid (index.per-chain-per-category, index.like-for-like,
 * index.cards-toggle; research R2, R3): each Chain's best unit price per
 * Product type from `chain_type_best` for the asked day, or the latest day
 * before it that a refresh computed. A View that names Stores, or a Country
 * with no computed day yet, reads `type_best` live; one SQL function behind
 * both paths keeps them equal. The arithmetic is src/lib/price-index.ts.
 */
import { type SQL, sql } from "drizzle-orm";

import type { PriceIndexRow } from "#/lib/explore-rows";
import { priceIndex, referenceQuantity } from "#/lib/price-index";
import type { CountryCode, FilterKey, View } from "#/lib/view";
import type { Db, Tx } from "../db.server";
import { staleChainsSql } from "./prices-sql.server";

interface InputRow {
	chain: string;
	chain_name: string;
	category: string;
	category_name: string;
	sort_order: number;
	type: string;
	unit: "g" | "ml" | "piece";
	band_min: string | number;
	band_max: string | number;
	best_unit_no_card: string | number | null;
	best_unit_with_card: string | number | null;
}

const CURRENCY: Record<CountryCode, "GBP" | "EUR"> = { GB: "GBP", BG: "EUR" };

const num = (v: string | number | null): number | null =>
	v === null ? null : Number(v);

function isoDay(value: unknown): string {
	return value instanceof Date
		? value.toISOString().slice(0, 10)
		: String(value);
}

/** Where the day's best prices come from, and the day they are for. */
async function bestSource(
	tx: Tx,
	country: CountryCode,
	day: string,
	stores: readonly string[] | undefined,
): Promise<{ from: SQL; day: string }> {
	if (stores && stores.length > 0)
		return {
			from: sql`type_best(${country}, ${day}::date, array[${sql.join(
				stores.map((s) => sql`${s}::uuid`),
				sql`, `,
			)}])`,
			day,
		};
	const [latest] = (await tx.execute(sql`
		select max(day) as day from chain_type_best
		where country_code = ${country} and day <= ${day}::date`)) as unknown as Array<{
		day: string | Date | null;
	}>;
	if (latest?.day)
		return {
			from: sql`(select * from chain_type_best where country_code = ${country} and day = ${isoDay(latest.day)}::date)`,
			day: isoDay(latest.day),
		};
	return { from: sql`type_best(${country}, ${day}::date, null)`, day };
}

export interface IndexAnswer {
	rows: PriceIndexRow[];
	/** The rows before paging. */
	total: number;
	emptiedBy: FilterKey | null;
}

export async function indexRows(
	tx: Tx,
	view: View,
	opts: { day: string; cardsHeld: readonly string[] },
): Promise<IndexAnswer> {
	const country = view.countries?.[0];
	if (!country) return { rows: [], total: 0, emptiedBy: "countries" };
	const source = await bestSource(tx, country, opts.day, view.stores);
	const input = (await tx.execute(sql`
		select lower(c.country_code) || '-' || c.slug as chain, c.name as chain_name,
			k.slug as category, k.name_en as category_name, k.sort_order,
			pt.slug as type, pt.unit::text as unit, pt.band_min, pt.band_max,
			t.best_unit_no_card, t.best_unit_with_card
		from ${source.from} t
		join chain c on c.id = t.chain_id
		join product_type pt on pt.id = t.product_type_id
		join category k on k.id = pt.category_id
		where c.country_code = ${country}`)) as unknown as InputRow[];

	const inCategories = view.categories
		? input.filter((r) => view.categories?.includes(r.category))
		: input;
	const cells = priceIndex(
		inCategories.map((r) => ({
			chain: r.chain,
			category: r.category,
			type: r.type,
			unitNoCard: num(r.best_unit_no_card),
			unitWithCard: num(r.best_unit_with_card),
			referenceQuantity: referenceQuantity(
				r.unit,
				Number(r.band_min),
				Number(r.band_max),
			),
		})),
		{
			cards: view.cards,
			cardsHeld: new Set(opts.cardsHeld),
			minCoverage: view.minCoverage,
			...(view.chains ? { chains: view.chains } : {}),
		},
	);

	const chainName = new Map(input.map((r) => [r.chain, r.chain_name]));
	const category = new Map(
		input.map((r) => [
			r.category,
			{ name: r.category_name, order: r.sort_order },
		]),
	);
	const rows: PriceIndexRow[] = cells.map((c) => ({
		country,
		day: source.day,
		category: c.category,
		categoryName: category.get(c.category)?.name ?? c.category,
		chain: c.chain,
		chainName: chainName.get(c.chain) ?? c.chain,
		typesPriced: c.typesPriced,
		typesInCategory: c.typesInCategory,
		ranked: c.ranked,
		sharedTypes: c.sharedTypes,
		shared: c.shared,
		totalMinor: c.totalMinor,
		vsCheapestPct: c.vsCheapestPct,
		rank: c.rank,
		cheapest: c.cheapest,
		usesCardPrices: c.usesCardPrices,
		currency: CURRENCY[country],
	}));

	const order = (r: PriceIndexRow) => category.get(r.category)?.order ?? 0;
	const compare = (a: PriceIndexRow, b: PriceIndexRow): number => {
		for (const s of view.sort ?? []) {
			const sign = s.dir === "asc" ? 1 : -1;
			let d = 0;
			if (s.by === "category") d = order(a) - order(b);
			else if (s.by === "chain") d = a.chainName.localeCompare(b.chainName);
			else if (s.by === "rank" || s.by === "total") {
				const key = s.by === "rank" ? "rank" : "totalMinor";
				const av = a[key];
				const bv = b[key];
				// Unranked cells go last either way.
				if (av === null || bv === null)
					d = av === bv ? 0 : av === null ? 1 : -1;
				else d = (av - bv) * sign;
				if (d !== 0) return d;
				continue;
			}
			if (d !== 0) return d * sign;
		}
		return (
			a.chainName.localeCompare(b.chainName) || a.chain.localeCompare(b.chain)
		);
	};
	rows.sort(compare);

	// With no input and no Stores, the Country has no index yet (no Product
	// has a Product type, or no fresh Prices): no filter removed anything,
	// and the Index needs its one Country, so none is named.
	let emptiedBy: FilterKey | null = null;
	if (rows.length === 0)
		emptiedBy =
			input.length === 0
				? view.stores
					? "stores"
					: null
				: inCategories.length === 0
					? "categories"
					: "chains";
	return { rows, total: rows.length, emptiedBy };
}

/** A Chain the index leaves out because all its Prices are stale. */
export interface StaleChain {
	chain: string;
	chainName: string;
	/** The last day any of its Prices was seen; null when never. */
	lastSeen: string | null;
}

/** The Chains of a Country whose Prices are all stale on the day. */
export async function staleChains(
	db: Db | Tx,
	country: CountryCode,
	day: string,
): Promise<StaleChain[]> {
	const rows = (await db.execute(
		staleChainsSql(country, day),
	)) as unknown as Array<{
		chain: string;
		chain_name: string;
		last_seen: string | Date | null;
	}>;
	return rows.map((r) => ({
		chain: r.chain,
		chainName: r.chain_name,
		lastSeen: r.last_seen === null ? null : isoDay(r.last_seen),
	}));
}
