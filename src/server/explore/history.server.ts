/**
 * One Product type across Chains (explore.product-type-page; GET
 * /api/v1/types/{slug}): its current Prices ranked by unit price, the ones
 * outside its size band apart, and each Chain's lowest in-band unit price
 * per day over the last `days` days, flagging days with only stale Prices.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";

import { addDays } from "#/lib/dates";
import { PriceRow, TypePhoto } from "#/lib/explore-rows";
import { type CountryCode, ViewSchema } from "#/lib/view";
import type { Shopper } from "../agent/shopper.server";
import type { Db, Tx } from "../db.server";
import { typePhotos } from "../prices/photos.server";
import { runView, todayByCountry } from "./run-view.server";

export const HistoryPoint = z.object({
	day: z.string(),
	unitPriceMinor: z.number(),
	stale: z.boolean().describe("Every Price that day was stale."),
});
export const ChainHistory = z.object({
	chain: z.string(),
	chainName: z.string(),
	points: z.array(HistoryPoint),
});
export type ChainHistory = z.infer<typeof ChainHistory>;

export const TypeDetail = z.object({
	type: z.object({
		slug: z.string(),
		nameEn: z.string(),
		nameBg: z.string(),
		unit: z.enum(["g", "ml", "piece"]),
		bandMin: z.number(),
		bandMax: z.number(),
		imageUrl: TypePhoto,
	}),
	category: z.object({
		slug: z.string(),
		nameEn: z.string(),
		nameBg: z.string(),
	}),
	rows: z
		.array(PriceRow)
		.describe("Current, in band, cheapest unit price first."),
	outsideBand: z
		.array(PriceRow)
		.describe("Current, but outside the size band or with no size."),
	history: z.array(ChainHistory),
});
export type TypeDetail = z.infer<typeof TypeDetail>;

interface TypeRow {
	id: string;
	slug: string;
	name_en: string;
	name_bg: string;
	unit: "g" | "ml" | "piece";
	band_min: string | number;
	band_max: string | number;
	category: string;
	category_en: string;
	category_bg: string;
}

export async function typeHistory(
	db: Db | Tx,
	opts: { typeId: string; country: CountryCode; days: number; today: string },
): Promise<ChainHistory[]> {
	const from = addDays(opts.today, -(opts.days - 1));
	const rows = (await db.execute(sql`
		with days as (
			select d::date as day from generate_series(${from}::date, ${opts.today}::date, interval '1 day') d
		), last_ok as (
			select r.source_id, max(r.for_date) as for_date from run r where r.outcome = 'ok' group by r.source_id
		), priced as (
			select lower(c.country_code) || '-' || c.slug as chain, c.name as chain_name, d.day,
				round(p.amount_minor::numeric * case when pr.size_unit = 'piece' then 1 else 1000 end
					/ (pr.size_quantity * pr.pack_count), 2) as unit_price,
				(p.seen_to is null and d.day - case when s.coverage = 'partial'
					then coalesce(p.last_seen_on, p.seen_from) else coalesce(lo.for_date, p.seen_from) end
					> s.freshness_days) as stale
			from days d
			join price p on p.seen_from <= d.day and (p.seen_to is null or p.seen_to >= d.day)
			join product pr on pr.id = p.product_id
			join product_type pt on pt.id = pr.product_type_id
			join chain c on c.id = pr.chain_id
			join source s on s.id = p.source_id
			left join last_ok lo on lo.source_id = s.id
			where pt.id = ${opts.typeId} and c.country_code = ${opts.country}
				and pr.size_quantity is not null and pr.size_unit = pt.unit
				and pr.size_quantity * pr.pack_count between pt.band_min and pt.band_max
		)
		select chain, min(chain_name) as chain_name, day,
			coalesce(min(unit_price) filter (where not stale), min(unit_price)) as unit_price,
			bool_and(stale) as stale
		from priced group by chain, day order by chain, day`)) as unknown as Array<{
		chain: string;
		chain_name: string;
		day: string | Date;
		unit_price: string | number;
		stale: boolean;
	}>;
	const byChain = new Map<string, ChainHistory>();
	for (const r of rows) {
		const entry = byChain.get(r.chain) ?? {
			chain: r.chain,
			chainName: r.chain_name,
			points: [],
		};
		entry.points.push({
			day:
				r.day instanceof Date
					? r.day.toISOString().slice(0, 10)
					: String(r.day),
			unitPriceMinor: Number(r.unit_price),
			stale: Boolean(r.stale),
		});
		byChain.set(r.chain, entry);
	}
	return [...byChain.values()];
}

export async function typeDetail(
	db: Db,
	shopper: Shopper,
	opts: { slug: string; country: CountryCode; days: number },
): Promise<TypeDetail | null> {
	const [type] = (await db.execute(sql`
		select pt.id, pt.slug, pt.name_en, pt.name_bg, pt.unit::text as unit, pt.band_min, pt.band_max,
			k.slug as category, k.name_en as category_en, k.name_bg as category_bg
		from product_type pt join category k on k.id = pt.category_id
		where pt.slug = ${opts.slug}`)) as unknown as TypeRow[];
	if (!type) return null;
	const answer = await runView(
		db,
		shopper,
		ViewSchema.parse({
			show: "prices",
			countries: [opts.country],
			types: [opts.slug],
			stale: "exclude",
			pageSize: 500,
		}),
	);
	const unitOk = { g: "kg", ml: "L", piece: "piece" }[type.unit];
	const min = Number(type.band_min);
	const max = Number(type.band_max);
	const sizes = (await db.execute(sql`
		select p.id, p.size_quantity * p.pack_count as total, p.size_unit::text as unit
		from product p where p.product_type_id = ${type.id}`)) as unknown as Array<{
		id: string;
		total: string | number | null;
		unit: string | null;
	}>;
	const inBand = new Set(
		sizes
			.filter(
				(s) =>
					s.total !== null &&
					s.unit === type.unit &&
					Number(s.total) >= min &&
					Number(s.total) <= max,
			)
			.map((s) => s.id),
	);
	const rows = (answer.rows as PriceRow[]).filter(
		(r) => r.unit === unitOk && inBand.has(r.productId),
	);
	const outsideBand = (answer.rows as PriceRow[]).filter(
		(r) => !(r.unit === unitOk && inBand.has(r.productId)),
	);
	const [photo] = await typePhotos(db, {
		country: opts.country,
		ids: [type.id],
	});
	return {
		type: {
			slug: type.slug,
			nameEn: type.name_en,
			nameBg: type.name_bg,
			unit: type.unit,
			bandMin: min,
			bandMax: max,
			imageUrl: photo?.imageUrl ?? null,
		},
		category: {
			slug: type.category,
			nameEn: type.category_en,
			nameBg: type.category_bg,
		},
		rows,
		outsideBand,
		history: await typeHistory(db, {
			typeId: type.id,
			country: opts.country,
			days: opts.days,
			today: todayByCountry()[opts.country],
		}),
	};
}
