/**
 * Search Products and Product types by name in Bulgarian or English
 * (explore.search; research R8). Matching lower-cases with the ICU
 * collation, since the shared cluster's C locale leaves Cyrillic capitals
 * as they are. Ranked: a name that starts with the text, then by where the
 * text sits in the name, then shorter names.
 */
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";

import { ProductPhoto, sizeText, TypePhoto } from "#/lib/explore-rows";
import type { CountryCode } from "#/lib/view";
import type { Db, Tx } from "../db.server";
import { typePhotos } from "../prices/photos.server";
import { escapeLike } from "./prices-sql.server";

export const SearchAnswer = z.object({
	types: z.array(
		z.object({
			slug: z.string(),
			nameEn: z.string(),
			nameBg: z.string(),
			category: z.string(),
			unit: z.enum(["g", "ml", "piece"]),
			imageUrl: TypePhoto.describe(
				"A photo for the Product type (https): its cheapest fresh Product's photo, in the asked Country (absent: GB, then BG); null when none has one.",
			),
		}),
	),
	products: z.array(
		z.object({
			id: z.string(),
			name: z.string(),
			brand: z.string().nullable(),
			imageUrl: ProductPhoto,
			chain: z.string().describe("Chain key."),
			type: z.string().nullable().describe("Product type slug."),
			sizeLabel: z.string().nullable(),
		}),
	),
});
export type SearchAnswer = z.infer<typeof SearchAnswer>;

const ICU = sql.raw(`COLLATE "und-x-icu"`);

export async function searchCatalog(
	db: Db | Tx,
	opts: { q: string; country?: CountryCode; limit?: number },
): Promise<SearchAnswer> {
	const q = opts.q.trim();
	const limit = opts.limit ?? 20;
	if (!q) return { types: [], products: [] };
	const text = sql`lower(${q} ${ICU})`;
	const like = sql`'%' || lower(${escapeLike(q)} ${ICU}) || '%'`;
	const pos = (col: SQL) => sql`strpos(lower(${col} ${ICU}), ${text})`;
	const country = opts.country
		? sql`and (
			exists (
				select 1 from product p join chain c on c.id = p.chain_id
				where p.product_type_id = pt.id and c.country_code = ${opts.country})
			or (${opts.country} = 'GB' and pt.uk_staple)
			or (${opts.country} = 'BG' and pt.kzp_category is not null))`
		: sql``;
	const types = (await db.execute(sql`
		select pt.slug, pt.name_en, pt.name_bg, k.slug as category, pt.unit::text as unit,
			least(nullif(${pos(sql`pt.name_en`)}, 0), nullif(${pos(sql`pt.name_bg`)}, 0)) as at,
			least(length(pt.name_en), length(pt.name_bg)) as len
		from product_type pt join category k on k.id = pt.category_id
		where (lower(pt.name_en ${ICU}) like ${like} or lower(pt.name_bg ${ICU}) like ${like})
			${country}
		order by (least(nullif(${pos(sql`pt.name_en`)}, 0), nullif(${pos(sql`pt.name_bg`)}, 0)) = 1) desc,
			at asc, len asc, pt.slug
		limit ${limit}`)) as unknown as Array<{
		slug: string;
		name_en: string;
		name_bg: string;
		category: string;
		unit: "g" | "ml" | "piece";
	}>;
	const products = (await db.execute(sql`
		select p.id, p.name, p.brand, p.image_url, lower(c.country_code) || '-' || c.slug as chain,
			pt.slug as type, p.size_quantity, p.size_unit::text as size_unit, p.pack_count,
			${pos(sql`p.name`)} as at
		from product p
		join chain c on c.id = p.chain_id
		left join product_type pt on pt.id = p.product_type_id
		where p.superseded_by is null
			and (lower(p.name ${ICU}) like ${like} or lower(coalesce(p.brand, '') ${ICU}) like ${like})
			${opts.country ? sql`and c.country_code = ${opts.country}` : sql``}
		order by (${pos(sql`p.name`)} = 1) desc, nullif(${pos(sql`p.name`)}, 0) asc nulls last,
			length(p.name) asc, p.id
		limit ${limit}`)) as unknown as Array<{
		id: string;
		name: string;
		brand: string | null;
		image_url: string | null;
		chain: string;
		type: string | null;
		size_quantity: string | number | null;
		size_unit: string | null;
		pack_count: number;
	}>;
	const slugs = types.map((t) => t.slug);
	const photo = new Map<string, string>();
	for (const country of opts.country ? [opts.country] : (["GB", "BG"] as const))
		for (const p of await typePhotos(db, { country, slugs }))
			if (!photo.has(p.slug)) photo.set(p.slug, p.imageUrl);
	return {
		types: types.map((t) => ({
			slug: t.slug,
			nameEn: t.name_en,
			nameBg: t.name_bg,
			category: t.category,
			unit: t.unit,
			imageUrl: photo.get(t.slug) ?? null,
		})),
		products: products.map((p) => ({
			id: p.id,
			name: p.name,
			brand: p.brand,
			imageUrl: p.image_url,
			chain: p.chain,
			type: p.type,
			sizeLabel: sizeText(p.size_quantity, p.size_unit, p.pack_count),
		})),
	};
}
