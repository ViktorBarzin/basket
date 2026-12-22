/**
 * One Product with its Chain, Product type and every Price interval it has
 * had (price.history-kept), for the product page (contracts/ui.md
 * `getProduct`).
 */
import { desc, eq } from "drizzle-orm";

import { type Size, sizeOf, unitLabel, unitPriceMinor } from "#/lib/units";
import {
	chain,
	country,
	type PriceKind,
	price,
	product,
	productType,
	type SourceKind,
	source,
	store,
	type typeSource,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";

type TypeSource = (typeof typeSource.enumValues)[number];

export interface PriceInterval {
	priceId: number;
	kind: PriceKind;
	amountMinor: number;
	unitPriceMinor: number | null;
	source: { slug: string; kind: SourceKind };
	store: { id: string; name: string } | null;
	/** First day this amount was seen. */
	seenFrom: string;
	/** Last day of the interval; null while it is open. */
	seenTo: string | null;
	/** Partial Sources: the last day the open interval was seen. */
	lastSeenOn: string | null;
	validFrom: string | null;
	validTo: string | null;
	mayIncludeCard: boolean;
}

export interface ProductDetail {
	product: {
		id: string;
		code: string;
		name: string;
		brand: string | null;
		ean: string | null;
		/** product.photo: the Source's photo address, or null. */
		imageUrl: string | null;
		size: Size | null;
		typeSource: TypeSource | null;
		supersededBy: string | null;
	};
	chain: {
		id: string;
		slug: string;
		name: string;
		loyaltyCardName: string | null;
		country: string;
		currency: string;
	};
	type: { id: string; nameEn: string; nameBg: string } | null;
	unitLabel: string | null;
	/** Newest first. */
	history: PriceInterval[];
}

export async function getProductDetail(
	db: Db | Tx,
	productId: string,
): Promise<ProductDetail | null> {
	const [row] = await db
		.select({ product, chain, currency: country.currency, type: productType })
		.from(product)
		.innerJoin(chain, eq(chain.id, product.chainId))
		.innerJoin(country, eq(country.code, chain.countryCode))
		.leftJoin(productType, eq(productType.id, product.productTypeId))
		.where(eq(product.id, productId));
	if (!row) return null;
	const size = sizeOf(row.product);
	const intervals = await db
		.select({
			price,
			sourceSlug: source.slug,
			sourceKind: source.kind,
			storeName: store.name,
		})
		.from(price)
		.innerJoin(source, eq(source.id, price.sourceId))
		.leftJoin(store, eq(store.id, price.storeId))
		.where(eq(price.productId, productId))
		.orderBy(desc(price.seenFrom), desc(price.id));
	return {
		product: {
			id: row.product.id,
			code: row.product.code,
			name: row.product.name,
			brand: row.product.brand,
			ean: row.product.ean,
			imageUrl: row.product.imageUrl,
			size,
			typeSource: row.product.typeSource,
			supersededBy: row.product.supersededBy,
		},
		chain: {
			id: row.chain.id,
			slug: row.chain.slug,
			name: row.chain.name,
			loyaltyCardName: row.chain.loyaltyCardName,
			country: row.chain.countryCode,
			currency: row.currency,
		},
		type: row.type
			? { id: row.type.id, nameEn: row.type.nameEn, nameBg: row.type.nameBg }
			: null,
		unitLabel: size ? unitLabel(size.unit) : null,
		history: intervals.map((i) => ({
			priceId: i.price.id,
			kind: i.price.kind,
			amountMinor: i.price.amountMinor,
			unitPriceMinor: unitPriceMinor(i.price.amountMinor, size),
			source: { slug: i.sourceSlug, kind: i.sourceKind },
			store:
				i.price.storeId && i.storeName
					? { id: i.price.storeId, name: i.storeName }
					: null,
			seenFrom: i.price.seenFrom,
			seenTo: i.price.seenTo,
			lastSeenOn: i.price.lastSeenOn,
			validFrom: i.price.validFrom,
			validTo: i.price.validTo,
			mayIncludeCard: i.price.mayIncludeCard,
		})),
	};
}
