/**
 * A Shopper moves a Product to another Product type (type.shopper-corrects,
 * data-model.md `type_correction`). The move replaces the stored type for
 * everyone, so it publishes to topic `null`, and it sets
 * `type_source = 'shopper'`, which no collection run or `types.assign`
 * ever overwrites (type.correction-sticks). The target is an existing type
 * or a new one, made with `origin = 'shopper'`.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { eq } from "drizzle-orm";

import { priceKeys, typeKeys } from "#/lib/query-keys";
import type { SizeUnit } from "#/lib/units";
import { product, productType, typeCorrection } from "../db/schema.server";
import type { Db } from "../db.server";
import { realtime } from "../realtime.server";
import { insertNewType } from "./assign.server";

export interface NewTypeInput {
	nameEn: string;
	nameBg: string;
	unit: SizeUnit;
	bandMin: number;
	bandMax: number;
}

export type MoveTarget = { typeId: string } | { newType: NewTypeInput };

/** Moves the Product in one transaction: the Product row, its audit row and the event. */
export async function moveProductType(
	db: Db,
	input: { productId: string; to: MoveTarget; shopperSub: string },
): Promise<{ productId: string; typeId: string }> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({ id: product.id, productTypeId: product.productTypeId })
			.from(product)
			.where(eq(product.id, input.productId))
			.for("update");
		if (!row) throw new ApiError(404, "not_found", "no such Product");

		let toTypeId: string;
		if ("typeId" in input.to) {
			const [type] = await tx
				.select({ id: productType.id })
				.from(productType)
				.where(eq(productType.id, input.to.typeId));
			if (!type)
				throw new ApiError(400, "unknown_type", "no such Product type");
			if (type.id === row.productTypeId)
				throw new ApiError(
					409,
					"same_type",
					"the Product already has that Product type",
				);
			toTypeId = type.id;
		} else {
			const t = input.to.newType;
			toTypeId = await insertNewType(
				tx,
				{
					name_en: t.nameEn,
					name_bg: t.nameBg,
					unit: t.unit,
					band_min: t.bandMin,
					band_max: t.bandMax,
					search_terms_en: [],
					search_terms_bg: [],
				},
				"shopper",
			);
		}

		await tx.insert(typeCorrection).values({
			productId: row.id,
			fromTypeId: row.productTypeId,
			toTypeId,
			shopperSub: input.shopperSub,
		});
		await tx
			.update(product)
			.set({
				productTypeId: toTypeId,
				typeSource: "shopper",
				typeAssignedAt: new Date(),
			})
			.where(eq(product.id, row.id));
		await realtime.publishInTx(tx, null, {
			type: "invalidate",
			keys: [typeKeys.all, priceKeys.all],
			source: null,
		});
		return { productId: row.id, typeId: toTypeId };
	});
}
