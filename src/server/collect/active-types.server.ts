/**
 * The active Product types a type-driven Source searches (research R9): for
 * GB the UK staples (002 adds types with a recent Purchase), for BG every
 * type with Bulgarian search terms.
 */
import { asc, eq, sql } from "drizzle-orm";

import { productType } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import type { ActiveType } from "../sources/types.server";

export async function activeTypes(
	db: Db | Tx,
	countryCode: string,
): Promise<ActiveType[]> {
	const where =
		countryCode === "GB"
			? eq(productType.ukStaple, true)
			: sql`cardinality(${productType.searchTermsBg}) > 0`;
	return db
		.select({
			id: productType.id,
			slug: productType.slug,
			nameEn: productType.nameEn,
			nameBg: productType.nameBg,
			unit: productType.unit,
			bandMin: productType.bandMin,
			bandMax: productType.bandMax,
			searchTermsEn: productType.searchTermsEn,
			searchTermsBg: productType.searchTermsBg,
		})
		.from(productType)
		.where(where)
		.orderBy(asc(productType.slug));
}
