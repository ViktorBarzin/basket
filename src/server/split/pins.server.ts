/**
 * Pinned brands (split.pinned-brand): a Shopper fixes the brand that fills a
 * Product type on their list. The brand is kept as typed (trimmed) and
 * compared folded (data-model.md `pinned_brand.brand`). A write publishes
 * `dueKeys`, which holds the pins and the Split, to the owner's own topic.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, asc, eq, isNotNull } from "drizzle-orm";

import { dueKeys } from "#/lib/query-keys";
import { chain, pinnedBrand, product, productType } from "../db/schema.server";
import type { Db } from "../db.server";
import { realtime } from "../realtime.server";
import { topicOf } from "../receipts/common.server";
import { foldBrand } from "./offers.server";

export interface Pin {
	productTypeId: string;
	brand: string;
}

export async function listPinnedBrands(
	db: Db,
	ownerSub: string,
): Promise<Pin[]> {
	return db
		.select({
			productTypeId: pinnedBrand.productTypeId,
			brand: pinnedBrand.brand,
		})
		.from(pinnedBrand)
		.where(eq(pinnedBrand.ownerSub, ownerSub))
		.orderBy(asc(pinnedBrand.productTypeId));
}

/** Sets the pin of a type; a null or empty brand removes it. */
export async function setPinnedBrand(
	db: Db,
	ownerSub: string,
	input: { productTypeId: string; brand: string | null },
): Promise<Pin | null> {
	const brand = input.brand?.trim().replace(/\s+/g, " ") ?? "";
	return db.transaction(async (tx) => {
		const [type] = await tx
			.select({ id: productType.id })
			.from(productType)
			.where(eq(productType.id, input.productTypeId));
		if (!type) throw new ApiError(404, "not_found", "no such Product type");
		let pin: Pin | null = null;
		if (brand === "")
			await tx
				.delete(pinnedBrand)
				.where(
					and(
						eq(pinnedBrand.ownerSub, ownerSub),
						eq(pinnedBrand.productTypeId, type.id),
					),
				);
		else {
			await tx
				.insert(pinnedBrand)
				.values({ ownerSub, productTypeId: type.id, brand })
				.onConflictDoUpdate({
					target: [pinnedBrand.ownerSub, pinnedBrand.productTypeId],
					set: { brand },
				});
			pin = { productTypeId: type.id, brand };
		}
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [dueKeys.all],
			source: null,
		});
		return pin;
	});
}

/** The brands seen on Products of a type in a Country, one per folded name. */
export async function brandsForType(
	db: Db,
	input: { productTypeId: string; country: "GB" | "BG" },
): Promise<string[]> {
	const rows = await db
		.selectDistinct({ brand: product.brand })
		.from(product)
		.innerJoin(chain, eq(chain.id, product.chainId))
		.where(
			and(
				eq(product.productTypeId, input.productTypeId),
				eq(chain.countryCode, input.country),
				isNotNull(product.brand),
			),
		)
		.limit(500);
	const byFold = new Map<string, string>();
	for (const r of rows) {
		const brand = r.brand?.trim();
		if (brand && !byFold.has(foldBrand(brand)))
			byFold.set(foldBrand(brand), brand);
	}
	return [...byFold.values()].sort((a, b) => a.localeCompare(b, "en"));
}
