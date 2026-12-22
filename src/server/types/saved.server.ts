/**
 * A saved `types.assign` answer for the Products in the adapters' fixtures:
 * per Country, a Product name and the slug of its Product type. `bun run
 * seed:fixtures` applies it after the fixture runs, so a local database has
 * typed Products and a price index with no Claude call. A Product the
 * answer leaves out keeps waiting for the worker's `types.assign`.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { priceKeys, typeKeys } from "#/lib/query-keys";
import { chain, product, productType } from "../db/schema.server";
import type { Db } from "../db.server";
import { realtime } from "../realtime.server";

export const savedTypes = z.record(
	z.string().regex(/^[A-Z]{2}$/),
	z.record(z.string().min(1), z.string().min(1)),
);

export type SavedTypes = z.infer<typeof savedTypes>;

/**
 * Types each current Product the answer names that no one has typed yet:
 * no `types.assign` answer, no fixed hint and no Shopper's choice. Returns
 * how many it typed. Throws on a slug no Product type has.
 */
export async function applySavedTypes(
	db: Db,
	saved: SavedTypes,
): Promise<number> {
	const types = await db
		.select({ id: productType.id, slug: productType.slug })
		.from(productType);
	const idOf = new Map(types.map((t) => [t.slug, t.id]));
	return db.transaction(async (tx) => {
		let typed = 0;
		for (const [country, names] of Object.entries(saved)) {
			const bySlug = new Map<string, string[]>();
			for (const [name, slug] of Object.entries(names))
				bySlug.set(slug, [...(bySlug.get(slug) ?? []), name]);
			for (const [slug, list] of bySlug) {
				const typeId = idOf.get(slug);
				if (!typeId) throw new Error(`saved types: no Product type "${slug}"`);
				const written = await tx
					.update(product)
					.set({
						productTypeId: typeId,
						typeSource: "claude",
						typeAssignedAt: new Date(),
					})
					.where(
						and(
							inArray(product.name, list),
							inArray(
								product.chainId,
								tx
									.select({ id: chain.id })
									.from(chain)
									.where(eq(chain.countryCode, country)),
							),
							isNull(product.supersededBy),
							isNull(product.typeAssignedAt),
							isNull(product.typeSource),
						),
					)
					.returning({ id: product.id });
				typed += written.length;
			}
		}
		if (typed > 0)
			await realtime.publishInTx(tx, null, {
				type: "invalidate",
				keys: [typeKeys.all, priceKeys.all],
				source: null,
			});
		return typed;
	});
}
