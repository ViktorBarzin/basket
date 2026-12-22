/**
 * A Product type's photo (explore.photos): the photo of its cheapest fresh
 * Product in the Country. Products are never ranked across Countries
 * (explore.no-cross-country-sums).
 *
 * Ranking every current Price of a type on each call reads hundreds of
 * thousands of Prices in Bulgaria, so the cheapest comes from the index
 * `index.refresh` writes (`chain_type_best`, its latest day up to `day`):
 * the cheapest Chain's best Product that has a photo. A type the index
 * gives no photo for falls back to its Products that have one: the
 * cheapest fresh one by unit price, preferring sizes inside the band, then
 * any of them. Only those Products' Prices are read.
 */
import { sql } from "drizzle-orm";

import { todayIn } from "#/lib/dates";
import { seedCountries } from "../db/seed-data.server";
import type { Db, Tx } from "../db.server";

export interface TypePhoto {
	id: string;
	slug: string;
	imageUrl: string;
}

const arrayOf = (values: readonly string[], type: "text" | "uuid") =>
	sql`array[${sql.join(
		values.map((v) => sql`${v}`),
		sql`, `,
	)}]::${sql.raw(type)}[]`;

/**
 * The photo of each type named by `ids` or `slugs` that has one; a type
 * with no photo is left out. `day` defaults to today in the Country.
 */
export async function typePhotos(
	db: Db | Tx,
	opts: {
		country: "GB" | "BG";
		ids?: readonly string[];
		slugs?: readonly string[];
		day?: string;
	},
): Promise<TypePhoto[]> {
	const ids = opts.ids ?? [];
	const slugs = opts.slugs ?? [];
	if (ids.length === 0 && slugs.length === 0) return [];
	const tz =
		seedCountries.find((c) => c.code === opts.country)?.timeZone ?? "UTC";
	const day = opts.day ?? todayIn(tz);
	const rows = (await db.execute(sql`
		with t as (
			select pt.id, pt.slug, pt.unit, pt.band_min, pt.band_max
			from product_type pt
			where pt.id = any(${arrayOf(ids, "uuid")})
				or pt.slug = any(${arrayOf(slugs, "text")})
		),
		indexed as (
			select distinct on (b.product_type_id) b.product_type_id as id, pr.image_url
			from chain_type_best b
			cross join lateral (values
				(b.product_id_no_card, b.best_unit_no_card, 0),
				(b.product_id_with_card, b.best_unit_with_card, 1)
			) v(product_id, unit_price, card)
			join product pr on pr.id = v.product_id
			where b.country_code = ${opts.country}
				and b.day = (
					select max(day) from chain_type_best
					where country_code = ${opts.country} and day <= ${day}::date)
				and b.product_type_id in (select id from t)
				and pr.image_url is not null
				and pr.superseded_by is null
			order by b.product_type_id, v.unit_price, v.card, pr.id
		),
		candidate as (
			select t.id as type_id, t.unit, t.band_min, t.band_max, pr.id,
				pr.image_url, pr.size_quantity, pr.size_unit, pr.pack_count
			from t
			join product pr on pr.product_type_id = t.id
			join chain c on c.id = pr.chain_id
			where t.id not in (select id from indexed)
				and pr.image_url is not null
				and pr.superseded_by is null
				and c.country_code = ${opts.country}
		),
		best as (
			select cp.product_id,
				coalesce(
					min(cp.amount_minor) filter (where cp.kind <> 'card'),
					min(cp.amount_minor)
				) as amount
			from current_price(${day}::date, ${day}::date) cp
			where cp.product_id = any(array(select id from candidate))
				and cp.country_code = ${opts.country}
			group by cp.product_id
		),
		fallback as (
			select distinct on (k.type_id) k.type_id as id, k.image_url
			from candidate k
			left join best on best.product_id = k.id
			order by k.type_id,
				(best.product_id is not null) desc,
				(k.size_unit = k.unit
					and k.size_quantity * k.pack_count between k.band_min and k.band_max) desc nulls last,
				case when k.size_quantity > 0 and k.size_unit is not null then
					best.amount::float8 * case when k.size_unit = 'piece' then 1 else 1000 end
						/ (k.size_quantity::float8 * k.pack_count)
				end asc nulls last,
				k.id
		)
		select t.id, t.slug, coalesce(i.image_url, f.image_url) as image_url
		from t
		left join indexed i on i.id = t.id
		left join fallback f on f.id = t.id
		where coalesce(i.image_url, f.image_url) is not null`)) as unknown as Array<{
		id: string;
		slug: string;
		image_url: string;
	}>;
	return rows.map((r) => ({ id: r.id, slug: r.slug, imageUrl: r.image_url }));
}

/** Each Product's photo, by id; Products with none are left out. */
export async function productPhotos(
	db: Db | Tx,
	ids: readonly string[],
): Promise<Map<string, string>> {
	if (ids.length === 0) return new Map();
	const rows = (await db.execute(sql`
		select p.id, p.image_url from product p
		where p.id = any(${arrayOf(ids, "uuid")}) and p.image_url is not null`)) as unknown as Array<{
		id: string;
		image_url: string;
	}>;
	return new Map(rows.map((r) => [r.id, r.image_url]));
}

/** The photos as a lookup by type id. */
export async function typePhotoById(
	db: Db | Tx,
	country: "GB" | "BG",
	ids: readonly string[],
): Promise<Map<string, string>> {
	const rows = await typePhotos(db, { country, ids });
	return new Map(rows.map((r) => [r.id, r.imageUrl]));
}
