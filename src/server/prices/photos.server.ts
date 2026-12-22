/**
 * A Product type's photo (explore.photos): the photo of its cheapest fresh
 * Product in the Country, by unit price, preferring Products inside the
 * size band; when no fresh Product has a photo, any of the type's Products
 * in the Country that has one. Products are never ranked across Countries
 * (explore.no-cross-country-sums).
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
		best as (
			select cp.product_id,
				coalesce(
					min(cp.amount_minor) filter (where cp.kind <> 'card'),
					min(cp.amount_minor)
				) as amount
			from current_price(${day}::date, ${day}::date) cp
			join product pr on pr.id = cp.product_id
			where pr.product_type_id in (select id from t)
				and pr.image_url is not null
				and cp.country_code = ${opts.country}
			group by cp.product_id
		)
		select distinct on (t.id) t.id, t.slug, pr.image_url
		from t
		join product pr on pr.product_type_id = t.id
		join chain c on c.id = pr.chain_id
		left join best on best.product_id = pr.id
		where pr.image_url is not null
			and pr.superseded_by is null
			and c.country_code = ${opts.country}
		order by t.id,
			(best.product_id is not null) desc,
			(pr.size_unit = t.unit
				and pr.size_quantity * pr.pack_count between t.band_min and t.band_max) desc nulls last,
			case when pr.size_quantity > 0 and pr.size_unit is not null then
				best.amount::float8 * case when pr.size_unit = 'piece' then 1 else 1000 end
					/ (pr.size_quantity::float8 * pr.pack_count)
			end asc nulls last,
			pr.id`)) as unknown as Array<{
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
