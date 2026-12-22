/**
 * Categories (category.every-type-has-one): every Product type sits in one
 * Category, and a Shopper may move it to another. Categories are shared, so
 * a move publishes to topic `null`. The Price index reads each type's
 * Category when it reads, so a move needs no index refresh.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { asc, eq } from "drizzle-orm";

import { categoryKeys, indexKeys, typeKeys } from "#/lib/query-keys";
import { category, categoryMove, productType } from "./db/schema.server";
import type { Db, Tx } from "./db.server";
import { realtime } from "./realtime.server";

export interface CategoryWithTypes {
	slug: string;
	nameEn: string;
	nameBg: string;
	sortOrder: number;
	types: { id: string; slug: string; nameEn: string; nameBg: string }[];
}

export async function listCategories(
	db: Db | Tx,
): Promise<CategoryWithTypes[]> {
	const categories = await db
		.select()
		.from(category)
		.orderBy(asc(category.sortOrder));
	const types = await db
		.select({
			id: productType.id,
			slug: productType.slug,
			nameEn: productType.nameEn,
			nameBg: productType.nameBg,
			categoryId: productType.categoryId,
		})
		.from(productType)
		.orderBy(asc(productType.nameEn));
	return categories.map((c) => ({
		slug: c.slug,
		nameEn: c.nameEn,
		nameBg: c.nameBg,
		sortOrder: c.sortOrder,
		types: types
			.filter((t) => t.categoryId === c.id)
			.map(({ categoryId: _, ...t }) => t),
	}));
}

/** Moves a type to another Category, audited in `category_move`, in one transaction. */
export async function moveTypeCategory(
	db: Db,
	input: { typeId: string; category: string; shopperSub: string },
): Promise<{ typeId: string; category: string }> {
	return db.transaction(async (tx) => {
		const [type] = await tx
			.select({ id: productType.id, categoryId: productType.categoryId })
			.from(productType)
			.where(eq(productType.id, input.typeId))
			.for("update");
		if (!type) throw new ApiError(404, "not_found", "no such Product type");
		const [to] = await tx
			.select({ id: category.id })
			.from(category)
			.where(eq(category.slug, input.category));
		if (!to) throw new ApiError(400, "unknown_category", "no such Category");
		if (to.id === type.categoryId)
			throw new ApiError(
				409,
				"same_category",
				"the Product type is already in that Category",
			);
		await tx.insert(categoryMove).values({
			productTypeId: type.id,
			fromCategoryId: type.categoryId,
			toCategoryId: to.id,
			shopperSub: input.shopperSub,
		});
		await tx
			.update(productType)
			.set({ categoryId: to.id })
			.where(eq(productType.id, type.id));
		await realtime.publishInTx(tx, null, {
			type: "invalidate",
			keys: [categoryKeys.all, typeKeys.all, indexKeys.all],
			source: null,
		});
		return { typeId: type.id, category: input.category };
	});
}
