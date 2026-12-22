/**
 * The comparison query (data-model.md "Current Price", "Comparison pick",
 * "Size band"): for one Product type in one Country, the Price Basket uses
 * for each Product, read through the `price_status` SQL function.
 *
 * - Fresh and valid only (fresh.stale-after-limit, outcome.no-stale-as-current):
 *   a Product with nothing but stale Prices is listed apart and never ranked.
 * - In-store first (price.in-store-wins): at a Store, a fresh In-store price
 *   (gov file or Receipt) is used before any Online price.
 * - Leaflet fallback (collect.lidl-both-countries): a `leaflet` Price counts
 *   for a Chain only when no other kind of Source has a fresh Price for the type.
 * - The lowest Shelf or Promo price is picked; a Card price is shown beside it
 *   (price.card-needs-card), since holding a card is the Shopper's (003).
 * - Unit price per kg, L or piece (price.unit-price); Products outside the
 *   size band or with no size are listed apart (price.size-band).
 */
import { eq, sql } from "drizzle-orm";

import { todayIn } from "#/lib/dates";
import {
	inBand,
	type Size,
	type SizeUnit,
	sizeOf,
	unitLabel,
	unitPriceMinor,
} from "#/lib/units";
import {
	country,
	type PriceKind,
	productType,
	type SourceKind,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { typePhotos } from "./photos.server";

export interface ComparisonPrice {
	priceId: number;
	kind: PriceKind;
	amountMinor: number;
	unitPriceMinor: number | null;
	source: { slug: string; kind: SourceKind };
	/** The last day the Price was seen. */
	seenOn: string;
	validFrom: string | null;
	validTo: string | null;
	mayIncludeCard: boolean;
}

/**
 * Why a row is stale (fresh.stale-after-limit), as `price_status` decides:
 * a partial Source tracks each Price's own last sighting, so a Source that
 * runs fine can still have stopped seeing one Product; a snapshot Source
 * goes stale as a whole when it has no good run; a leaflet offer ends on
 * its end date.
 */
export type StaleReason =
	| { kind: "not_seen"; days: number }
	| { kind: "no_good_run"; days: number }
	| { kind: "offer_ended" };

export interface ComparisonRow extends ComparisonPrice {
	chain: {
		id: string;
		slug: string;
		name: string;
		loyaltyCardName: string | null;
	};
	store: { id: string; name: string } | null;
	product: {
		id: string;
		code: string;
		name: string;
		brand: string | null;
		/** product.photo: the Source's photo address, or null. */
		imageUrl: string | null;
		size: Size | null;
	};
	unitLabel: string;
	/** An Online price (price.online-labelled). */
	online: boolean;
	/** In-store: from the gov file or a Receipt. */
	inStore: boolean;
	stale: boolean;
	/** Null for a fresh row. */
	staleReason: StaleReason | null;
	/** A Card price, which needs the Chain's Loyalty card. */
	needsCard: boolean;
	/** The same Product's fresh Card price, when it has one. */
	card: ComparisonPrice | null;
	/** The cheapest row of its Chain (no Store) or of its Store. */
	best: boolean;
}

export interface Comparison {
	type: {
		id: string;
		slug: string;
		nameEn: string;
		nameBg: string;
		unit: SizeUnit;
		bandMin: number;
		bandMax: number;
		/** explore.photos: the photo of its cheapest fresh Product in the Country. */
		imageUrl: string | null;
	};
	country: string;
	date: string;
	/** Fresh, in band, ranked by unit price. */
	rows: ComparisonRow[];
	/** Products whose Prices are all stale: shown with a label, never ranked. */
	stale: ComparisonRow[];
	/** Fresh, but outside the size band or with no size. */
	outsideBand: ComparisonRow[];
}

interface CandidateRow {
	price_id: string | number;
	product_id: string;
	store_id: string | null;
	kind: PriceKind;
	amount_minor: number;
	may_include_card: boolean;
	valid_from: string | Date | null;
	valid_to: string | Date | null;
	source_kind: SourceKind;
	last_sighting: string | Date | null;
	fresh: boolean;
	source_slug: string;
	source_coverage: "partial" | "snapshot";
	freshness_days: number;
	chain_id: string;
	chain_slug: string;
	chain_name: string;
	loyalty_card_name: string | null;
	store_name: string | null;
	code: string;
	name: string;
	brand: string | null;
	image_url: string | null;
	size_quantity: string | number | null;
	size_unit: SizeUnit | null;
	pack_count: number;
}

function isoDate(value: string | Date | null): string | null {
	if (value === null) return null;
	return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

const IN_STORE: ReadonlySet<SourceKind> = new Set(["in_store", "receipt"]);
const KIND_ORDER: Record<PriceKind, number> = { shelf: 0, promo: 1, card: 2 };

function staleReason(c: CandidateRow): StaleReason {
	if (c.source_kind === "leaflet" && c.valid_to !== null)
		return { kind: "offer_ended" };
	const days = Number(c.freshness_days);
	return c.source_coverage === "partial"
		? { kind: "not_seen", days }
		: { kind: "no_good_run", days };
}

export async function getTypeComparison(
	db: Db | Tx,
	opts: { typeId: string; country: string; storeId?: string; date?: string },
): Promise<Comparison | null> {
	const [type] = await db
		.select()
		.from(productType)
		.where(eq(productType.id, opts.typeId));
	if (!type) return null;
	const [home] = await db
		.select()
		.from(country)
		.where(eq(country.code, opts.country));
	if (!home) return null;
	const date = opts.date ?? todayIn(home.timeZone);
	const storeFilter = opts.storeId
		? sql`and (ps.store_id = ${opts.storeId} or (ps.store_id is null and p.chain_id = (select chain_id from store where id = ${opts.storeId})))`
		: sql``;
	const candidates = (await db.execute(sql`
		select ps.price_id, ps.product_id, ps.store_id, ps.kind, ps.amount_minor,
			ps.may_include_card, ps.valid_from, ps.valid_to, ps.source_kind,
			ps.last_sighting, ps.fresh,
			s.slug as source_slug, s.coverage as source_coverage,
			s.freshness_days, c.id as chain_id, c.slug as chain_slug,
			c.name as chain_name, c.loyalty_card_name, st.name as store_name,
			p.code, p.name, p.brand, p.image_url, p.size_quantity, p.size_unit, p.pack_count
		from price_status(${date}::date, ${date}::date) ps
		join product p on p.id = ps.product_id
		join source s on s.id = ps.source_id
		join chain c on c.id = p.chain_id
		left join store st on st.id = ps.store_id
		where p.product_type_id = ${opts.typeId}
			and p.superseded_by is null
			and c.country_code = ${opts.country}
			and ps.valid
			${storeFilter}`)) as unknown as CandidateRow[];

	const band = {
		unit: type.unit,
		min: Number(type.bandMin),
		max: Number(type.bandMax),
	};

	// The leaflet fallback, per Chain: drop leaflet Prices where another kind is fresh.
	const chainsWithOtherFresh = new Set(
		candidates
			.filter((c) => c.fresh && c.source_kind !== "leaflet")
			.map((c) => c.chain_id),
	);
	const usable = candidates.filter(
		(c) => c.source_kind !== "leaflet" || !chainsWithOtherFresh.has(c.chain_id),
	);

	// One group per Product and Store scope; a Store-less group holds Chain-wide Prices.
	const groups = new Map<string, CandidateRow[]>();
	for (const c of usable) {
		const scope = opts.storeId ? opts.storeId : (c.store_id ?? "");
		const key = `${c.product_id}|${scope}`;
		const list = groups.get(key) ?? [];
		list.push(c);
		groups.set(key, list);
	}

	const toPrice = (c: CandidateRow, size: Size | null): ComparisonPrice => ({
		priceId: Number(c.price_id),
		kind: c.kind,
		amountMinor: c.amount_minor,
		unitPriceMinor: unitPriceMinor(c.amount_minor, size),
		source: { slug: c.source_slug, kind: c.source_kind },
		seenOn: isoDate(c.last_sighting) ?? "",
		validFrom: isoDate(c.valid_from),
		validTo: isoDate(c.valid_to),
		mayIncludeCard: c.may_include_card,
	});

	const rows: ComparisonRow[] = [];
	const stale: ComparisonRow[] = [];
	const outsideBand: ComparisonRow[] = [];
	for (const list of groups.values()) {
		const fresh = list.filter((c) => c.fresh);
		const pool = fresh.length > 0 ? fresh : list;
		// price.in-store-wins: In-store Prices first, Online only without them.
		const inStore = pool.filter((c) => IN_STORE.has(c.source_kind));
		const chosen = inStore.length > 0 ? inStore : pool;
		const eligible = chosen.filter((c) => c.kind !== "card");
		const ranked = (eligible.length > 0 ? eligible : chosen).sort(
			(a, b) =>
				a.amount_minor - b.amount_minor ||
				KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
		);
		const pick = ranked[0];
		if (!pick) continue;
		const size = sizeOf({
			sizeQuantity:
				pick.size_quantity === null ? null : Number(pick.size_quantity),
			sizeUnit: pick.size_unit,
			packCount: pick.pack_count,
		});
		const card =
			pick.kind === "card"
				? null
				: (chosen
						.filter((c) => c.kind === "card")
						.sort((a, b) => a.amount_minor - b.amount_minor)[0] ?? null);
		const scopeStore =
			opts.storeId && IN_STORE.has(pick.source_kind)
				? { id: opts.storeId, name: pick.store_name ?? "" }
				: pick.store_id
					? { id: pick.store_id, name: pick.store_name ?? "" }
					: null;
		const row: ComparisonRow = {
			...toPrice(pick, size),
			chain: {
				id: pick.chain_id,
				slug: pick.chain_slug,
				name: pick.chain_name,
				loyaltyCardName: pick.loyalty_card_name,
			},
			store: scopeStore,
			product: {
				id: pick.product_id,
				code: pick.code,
				name: pick.name,
				brand: pick.brand,
				imageUrl: pick.image_url,
				size,
			},
			unitLabel: unitLabel(type.unit),
			online: pick.source_kind === "online",
			inStore: IN_STORE.has(pick.source_kind),
			stale: !pick.fresh,
			staleReason: pick.fresh ? null : staleReason(pick),
			needsCard: pick.kind === "card",
			card: card ? toPrice(card, size) : null,
			best: false,
		};
		if (row.stale) stale.push(row);
		else if (!inBand(size, band)) outsideBand.push(row);
		else rows.push(row);
	}

	rows.sort(
		(a, b) =>
			(a.unitPriceMinor ?? Number.POSITIVE_INFINITY) -
				(b.unitPriceMinor ?? Number.POSITIVE_INFINITY) ||
			a.chain.name.localeCompare(b.chain.name),
	);
	const seenScope = new Set<string>();
	for (const row of rows) {
		const scope = row.store ? `store:${row.store.id}` : `chain:${row.chain.id}`;
		if (!seenScope.has(scope)) {
			seenScope.add(scope);
			row.best = true;
		}
	}
	const byName = (a: ComparisonRow, b: ComparisonRow) =>
		a.chain.name.localeCompare(b.chain.name) ||
		a.product.name.localeCompare(b.product.name);
	stale.sort(byName);
	outsideBand.sort(byName);
	const [photo] =
		opts.country === "GB" || opts.country === "BG"
			? await typePhotos(db, {
					country: opts.country,
					ids: [type.id],
					day: date,
				})
			: [];

	return {
		type: {
			id: type.id,
			slug: type.slug,
			nameEn: type.nameEn,
			nameBg: type.nameBg,
			unit: type.unit,
			bandMin: Number(type.bandMin),
			bandMax: Number(type.bandMax),
			imageUrl: photo?.imageUrl ?? null,
		},
		country: opts.country,
		date,
		rows,
		stale,
		outsideBand,
	};
}
