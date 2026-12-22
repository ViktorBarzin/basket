/**
 * Product type search (contracts/ui.md `searchTypes`): by name, in the
 * Shopper's language, filtered by Country. A type belongs to a Country when
 * it is seeded for it (UK staples for GB, the КЗП types for BG) or when a
 * Product of one of the Country's Chains has it.
 */
import { and, asc, eq, ilike, or, sql } from "drizzle-orm";

import type { SizeUnit } from "#/lib/units";
import { chain, product, productType } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { typePhotoById } from "./photos.server";

export interface TypeSummary {
	id: string;
	slug: string;
	/** The name in the Country's language. */
	name: string;
	nameEn: string;
	nameBg: string;
	unit: SizeUnit;
	band: [number, number];
	/** explore.photos: the photo of its cheapest fresh Product in the Country. */
	imageUrl: string | null;
}

export function languageOf(countryCode: string): "en" | "bg" {
	return countryCode === "BG" ? "bg" : "en";
}

function escapeLike(text: string): string {
	return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function searchTypes(
	db: Db | Tx,
	opts: { country: "GB" | "BG"; q: string; limit?: number },
): Promise<TypeSummary[]> {
	const language = languageOf(opts.country);
	const name = language === "bg" ? productType.nameBg : productType.nameEn;
	const seeded =
		opts.country === "GB"
			? eq(productType.ukStaple, true)
			: sql`${productType.kzpCategory} is not null`;
	const hasProduct = sql`exists (
		select 1 from ${product} join ${chain} on ${chain.id} = ${product.chainId}
		where ${product.productTypeId} = ${productType.id} and ${chain.countryCode} = ${opts.country})`;
	const q = opts.q.trim();
	const rows = await db
		.select({
			id: productType.id,
			slug: productType.slug,
			name,
			nameEn: productType.nameEn,
			nameBg: productType.nameBg,
			unit: productType.unit,
			bandMin: productType.bandMin,
			bandMax: productType.bandMax,
		})
		.from(productType)
		.where(
			and(
				or(seeded, hasProduct),
				q === ""
					? undefined
					: or(
							ilike(productType.nameEn, `%${escapeLike(q)}%`),
							ilike(productType.nameBg, `%${escapeLike(q)}%`),
						),
			),
		)
		.orderBy(asc(name))
		.limit(opts.limit ?? 50);
	const photos = await typePhotoById(
		db,
		opts.country,
		rows.map((r) => r.id),
	);
	return rows.map((r) => ({
		id: r.id,
		slug: r.slug,
		name: r.name,
		nameEn: r.nameEn,
		nameBg: r.nameBg,
		unit: r.unit,
		band: [Number(r.bandMin), Number(r.bandMax)],
		imageUrl: photos.get(r.id) ?? null,
	}));
}
