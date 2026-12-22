/**
 * A Product type's photo (explore.photos): the photo of its cheapest fresh
 * Product in the Country. Products are never ranked across Countries
 * (explore.no-cross-country-sums).
 *
 * Ranking a type's Prices reads hundreds of thousands of Prices in
 * Bulgaria, where one Product has a Price in each of hundreds of Stores. So
 * `index.refresh` ranks every type once per Country and day
 * (`typePhotoInsert`), and a read is one lookup in `product_type_photo`.
 * Only a type the latest refresh has no row for, such as one whose first
 * photo came after it, or whose picked Product a Shopper has since moved to
 * another type, is ranked on the read, over its own Products.
 */
import { type SQL, sql } from "drizzle-orm";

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
 * One row per type (`product_type_id`, `product_id`, `image_url`): its
 * Product with a photo that has a fresh Price and the lowest unit price,
 * preferring sizes inside the band and a price anyone pays over a Card
 * price; with no fresh one, any Product of the type with a photo. `types`
 * limits it to those type ids; null ranks every type of the Country.
 */
function rankedPhotos(
	country: "GB" | "BG",
	day: string,
	types: SQL | null,
): SQL {
	return sql`
		with candidate as (
			select pr.id, pr.product_type_id, pr.image_url, pr.size_quantity,
				pr.size_unit, pr.pack_count, pt.unit, pt.band_min, pt.band_max
			from product pr
			join chain c on c.id = pr.chain_id
			join product_type pt on pt.id = pr.product_type_id
			where c.country_code = ${country}
				and pr.image_url is not null
				and pr.superseded_by is null
				${types === null ? sql`` : sql`and pr.product_type_id in (${types})`}
		),
		best as (
			select cp.product_id,
				coalesce(
					min(cp.amount_minor) filter (where cp.kind <> 'card'),
					min(cp.amount_minor)
				) as amount
			from current_price(${day}::date, ${day}::date) cp
			where cp.product_id = any(array(select id from candidate))
				and cp.country_code = ${country}
			group by cp.product_id
		)
		select distinct on (k.product_type_id)
			k.product_type_id, k.id as product_id, k.image_url
		from candidate k
		left join best on best.product_id = k.id
		order by k.product_type_id,
			(best.product_id is not null) desc,
			(k.size_unit = k.unit
				and k.size_quantity * k.pack_count between k.band_min and k.band_max) desc nulls last,
			case when k.size_quantity > 0 and k.size_unit is not null then
				best.amount::float8 * case when k.size_unit = 'piece' then 1 else 1000 end
					/ (k.size_quantity::float8 * k.pack_count)
			end asc nulls last,
			k.id`;
}

/** The insert `index.refresh` runs after it clears the Country and day. */
export function typePhotoInsert(country: "GB" | "BG", day: string): SQL {
	return sql`
		insert into product_type_photo (country_code, day, product_type_id, product_id)
		select ${country}, ${day}::date, r.product_type_id, r.product_id
		from (${rankedPhotos(country, day, null)}) r`;
}

/**
 * The photo of each type named by `ids` or `slugs` that has one; a type
 * with no photo is left out. `day` defaults to today in the Country; the
 * latest refresh up to it is read.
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
			select pt.id, pt.slug
			from product_type pt
			where pt.id = any(${arrayOf(ids, "uuid")})
				or pt.slug = any(${arrayOf(slugs, "text")})
		),
		indexed as (
			select p.product_type_id as id, pr.image_url
			from product_type_photo p
			join product pr on pr.id = p.product_id
				and pr.product_type_id = p.product_type_id
			where p.country_code = ${opts.country}
				and p.day = (
					select max(day) from product_type_photo
					where country_code = ${opts.country} and day <= ${day}::date)
				and p.product_type_id in (select id from t)
				and pr.image_url is not null
		),
		fallback as (${rankedPhotos(
			opts.country,
			day,
			sql`select id from t where id not in (select id from indexed)`,
		)})
		select t.id, t.slug, coalesce(i.image_url, f.image_url) as image_url
		from t
		left join indexed i on i.id = t.id
		left join fallback f on f.product_type_id = t.id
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
