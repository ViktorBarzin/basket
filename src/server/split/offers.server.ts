/**
 * Offers (research R1): what each Due list item costs at each of My stores
 * on the Trip date. `loadOfferRows` reads every candidate Price in one
 * query through 001's `current_price(as_of, valid_on)`, so only fresh
 * Prices valid on the Trip date arrive (split.fresh-prices-only). `offers`
 * is pure and applies the rest:
 *
 * - Leaflet fallback: a leaflet Price counts for a Chain and Product type
 *   only when no other kind of Source has a fresh Price for it.
 * - Candidates: Products of the type at the Store's Chain, inside the size
 *   band (price.size-band); with a Pinned brand, only that brand
 *   (split.pinned-brand).
 * - Per Product: the Store's In-store prices if it has any, else the
 *   Chain's Online prices (price.in-store-wins); the lowest of Shelf, Promo
 *   and, when the Shopper holds the card, Card (split.card-price-if-held).
 * - The lowest unit price wins (split.any-brand-default); the item costs
 *   that pack's price times the quantity on the Due list.
 */
import { sql } from "drizzle-orm";

import { sizeText } from "#/lib/format";
import type { NoOffer, NoOfferReason, Offer } from "#/lib/split";
import { inBand, type SizeUnit, sizeOf, unitPriceMinor } from "#/lib/units";
import type { PriceKind, SourceKind } from "../db/schema.server";
import type { Db, Tx } from "../db.server";

/** One current Price with its Product, as `loadOfferRows` reads it. */
export interface OfferRow {
	productId: string;
	productTypeId: string;
	productName: string;
	brand: string | null;
	sizeQuantity: number | null;
	sizeUnit: SizeUnit | null;
	packCount: number;
	chainId: string;
	/** Null: every Store of the Chain (most Online prices). */
	storeId: string | null;
	sourceKind: SourceKind;
	kind: PriceKind;
	amountMinor: number;
	mayIncludeCard: boolean;
}

export interface OfferType {
	id: string;
	unit: SizeUnit;
	bandMin: number;
	bandMax: number;
}

export interface OffersInput {
	items: ReadonlyArray<{ productTypeId: string; quantity: number }>;
	stores: ReadonlyArray<{ storeId: string; chainId: string }>;
	types: readonly OfferType[];
	rows: readonly OfferRow[];
	/** Chains whose Loyalty card the Shopper holds. */
	heldChains: ReadonlySet<string>;
	/** Pinned brands by Product type id. */
	pins: ReadonlyMap<string, string>;
}

const IN_STORE: ReadonlySet<SourceKind> = new Set(["in_store", "receipt"]);
const KIND_ORDER: Record<PriceKind, number> = { shelf: 0, promo: 1, card: 2 };

/** A brand compared after case and space folding (data-model.md `pinned_brand.brand`). */
export function foldBrand(brand: string): string {
	return brand.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

/** The leaflet fallback: drop leaflet rows where another kind prices the Chain and type. */
function withoutShadowedLeaflets(rows: readonly OfferRow[]): OfferRow[] {
	const other = new Set(
		rows
			.filter((r) => r.sourceKind !== "leaflet")
			.map((r) => `${r.chainId}|${r.productTypeId}`),
	);
	return rows.filter(
		(r) =>
			r.sourceKind !== "leaflet" ||
			!other.has(`${r.chainId}|${r.productTypeId}`),
	);
}

/** The Price a Product sells at in one Store, or null when none is usable. */
function priceAtStore(
	rows: readonly OfferRow[],
	storeId: string,
	heldChains: ReadonlySet<string>,
): OfferRow | null {
	const inStore = rows.filter(
		(r) => IN_STORE.has(r.sourceKind) && r.storeId === storeId,
	);
	const group =
		inStore.length > 0
			? inStore
			: rows.filter((r) => !IN_STORE.has(r.sourceKind));
	const usable = group.filter(
		(r) => r.kind !== "card" || heldChains.has(r.chainId),
	);
	usable.sort(
		(a, b) =>
			a.amountMinor - b.amountMinor || KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
	);
	return usable[0] ?? null;
}

export function offers(input: OffersInput): {
	offers: Offer[];
	noOffers: NoOffer[];
} {
	const types = new Map(input.types.map((t) => [t.id, t]));
	const rows = withoutShadowedLeaflets(input.rows);
	const out: Offer[] = [];
	const none: NoOffer[] = [];

	for (const item of input.items) {
		const type = types.get(item.productTypeId);
		const pin = input.pins.get(item.productTypeId);
		for (const store of input.stores) {
			const miss = (reason: NoOfferReason) =>
				none.push({
					productTypeId: item.productTypeId,
					storeId: store.storeId,
					reason,
				});
			const here = rows.filter(
				(r) =>
					r.productTypeId === item.productTypeId &&
					r.chainId === store.chainId &&
					(r.storeId === null || r.storeId === store.storeId),
			);
			const branded =
				pin === undefined
					? here
					: here.filter(
							(r) => r.brand !== null && foldBrand(r.brand) === foldBrand(pin),
						);
			if (pin !== undefined && here.length > 0 && branded.length === 0) {
				miss("pinned_brand_not_sold");
				continue;
			}
			const byProduct = new Map<string, OfferRow[]>();
			for (const r of branded) {
				const list = byProduct.get(r.productId) ?? [];
				list.push(r);
				byProduct.set(r.productId, list);
			}
			let best: {
				row: OfferRow;
				unit: number;
			} | null = null;
			let priced = false;
			for (const list of byProduct.values()) {
				const pick = priceAtStore(list, store.storeId, input.heldChains);
				if (!pick) continue;
				priced = true;
				const size = sizeOf(pick);
				if (
					!type ||
					!inBand(size, {
						unit: type.unit,
						min: type.bandMin,
						max: type.bandMax,
					})
				)
					continue;
				const unit = unitPriceMinor(pick.amountMinor, size);
				if (unit === null) continue;
				const better =
					best === null ||
					unit < best.unit ||
					(unit === best.unit &&
						(pick.amountMinor < best.row.amountMinor ||
							(pick.amountMinor === best.row.amountMinor &&
								pick.productId < best.row.productId)));
				if (better) best = { row: pick, unit };
			}
			if (!best) {
				miss(priced ? "no_size" : "no_fresh_price");
				continue;
			}
			const { row } = best;
			out.push({
				productTypeId: item.productTypeId,
				storeId: store.storeId,
				productId: row.productId,
				productName: row.productName,
				sizeLabel: sizeText(sizeOf(row), "en"),
				quantity: item.quantity,
				kind: row.kind,
				costMinor: row.amountMinor * item.quantity,
				online: row.sourceKind === "online",
				mayIncludeCard: row.mayIncludeCard,
			});
		}
	}
	return { offers: out, noOffers: none };
}

interface RawOfferRow {
	product_id: string;
	product_type_id: string;
	product_name: string;
	brand: string | null;
	size_quantity: string | number | null;
	size_unit: SizeUnit | null;
	pack_count: number;
	chain_id: string;
	store_id: string | null;
	source_kind: SourceKind;
	kind: PriceKind;
	amount_minor: number;
	may_include_card: boolean;
}

/**
 * Every current Price for the given Product types at the given Chains: fresh
 * on `asOf` (today in the Country) and valid on `validOn` (the Trip date).
 */
export async function loadOfferRows(
	db: Db | Tx,
	opts: {
		asOf: string;
		validOn: string;
		typeIds: readonly string[];
		chainIds: readonly string[];
	},
): Promise<OfferRow[]> {
	if (opts.typeIds.length === 0 || opts.chainIds.length === 0) return [];
	const ids = (list: readonly string[]) =>
		sql.join(
			list.map((id) => sql`${id}::uuid`),
			sql`, `,
		);
	const rows = (await db.execute(sql`
		select cp.product_id, p.product_type_id, p.name as product_name, p.brand,
			p.size_quantity, p.size_unit, p.pack_count, p.chain_id, cp.store_id,
			cp.source_kind, cp.kind, cp.amount_minor, cp.may_include_card
		from current_price(${opts.asOf}::date, ${opts.validOn}::date) cp
		join product p on p.id = cp.product_id
		where p.superseded_by is null
			and p.product_type_id in (${ids(opts.typeIds)})
			and p.chain_id in (${ids(opts.chainIds)})`)) as unknown as RawOfferRow[];
	return rows.map((r) => ({
		productId: r.product_id,
		productTypeId: r.product_type_id,
		productName: r.product_name,
		brand: r.brand,
		sizeQuantity: r.size_quantity === null ? null : Number(r.size_quantity),
		sizeUnit: r.size_unit,
		packCount: r.pack_count,
		chainId: r.chain_id,
		storeId: r.store_id,
		sourceKind: r.source_kind,
		kind: r.kind,
		amountMinor: r.amount_minor,
		mayIncludeCard: r.may_include_card,
	}));
}
