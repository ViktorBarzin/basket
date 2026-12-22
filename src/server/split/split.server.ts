/**
 * The Split of one Shopper's Due list (research R2 to R4). `computeSplit`
 * reads My stores in the list's Country, the Shopper's Loyalty cards, N,
 * the Minimum saving and Pinned brands, loads the offer rows in one query,
 * and runs the pure `offers()` and `split()`. It writes nothing, so agents
 * read it through `splitForCountry` (004 agent.tools) and the page through
 * `splitForTrip`. `openSplit` runs once per page opening: it keeps the
 * Trip's latest Split as its snapshot (for outcome.saving-real) and tracks
 * `split.opened` (outcome.split-used).
 */
import { ApiError } from "@viktorbarzin/runtime";
import {
	track as sendEvent,
	type TrackParams,
} from "@viktorbarzin/telemetry/server";
import { and, asc, eq, inArray } from "drizzle-orm";

import { todayIn } from "#/lib/dates";
import { type Split, type SplitCountry, split } from "#/lib/split";
import {
	chain,
	country,
	myStore,
	pinnedBrand,
	productType,
	splitSnapshot,
	store,
	trip,
} from "../db/schema.server";
import type { Db } from "../db.server";
import { type DueList, getDueList } from "../due/list.server";
import { productPhotos } from "../prices/photos.server";
import { heldChainIds, splitSettings } from "./my-stores.server";
import { loadOfferRows, offers } from "./offers.server";

export interface SplitView {
	/** The open Trip; null when an agent reads a Due list with no Trip yet. */
	trip: { id: string; date: string } | null;
	country: SplitCountry;
	currency: string;
	/** The Due list's Product types, for names and photos (explore.photos). */
	types: Array<{
		id: string;
		slug: string;
		nameEn: string;
		nameBg: string;
		imageUrl: string | null;
	}>;
	/** My stores in the Country, in the order they were added. */
	myStores: Array<{ id: string; name: string; chain: string }>;
	split: Split;
	/**
	 * product.photo: the photo of each Product the Split buys, by Product
	 * id. A Product with no photo is left out.
	 */
	productPhotos: Record<string, string>;
}

/** A Store's name as the Split shows it: with its Chain unless the name has it. */
export function storeLabel(storeName: string, chainName: string): string {
	return storeName.toLowerCase().includes(chainName.toLowerCase())
		? storeName
		: `${chainName} ${storeName}`;
}

/** My stores in one Country, oldest first (split.only-my-stores). */
export async function myStoresIn(
	db: Db,
	ownerSub: string,
	countryCode: string,
): Promise<
	Array<{ id: string; name: string; chain: string; chainId: string }>
> {
	const rows = await db
		.select({
			id: store.id,
			name: store.name,
			chain: chain.name,
			chainId: chain.id,
		})
		.from(myStore)
		.innerJoin(store, eq(store.id, myStore.storeId))
		.innerJoin(chain, eq(chain.id, store.chainId))
		.where(
			and(eq(myStore.ownerSub, ownerSub), eq(chain.countryCode, countryCode)),
		)
		.orderBy(asc(myStore.addedAt), asc(store.id));
	return rows.map((r) => ({ ...r, name: storeLabel(r.name, r.chain) }));
}

export async function computeSplit(
	db: Db,
	ownerSub: string,
	list: DueList,
	opts: { now?: Date } = {},
): Promise<SplitView> {
	const [home] = await db
		.select()
		.from(country)
		.where(eq(country.code, list.country));
	if (!home) throw new ApiError(404, "not_found", `no Country ${list.country}`);
	const today = todayIn(home.timeZone, opts.now);
	const typeIds = list.items.map((i) => i.type.id);
	const [stores, settings, held, pins, types] = await Promise.all([
		myStoresIn(db, ownerSub, list.country),
		splitSettings(db, ownerSub, list.country),
		heldChainIds(db, ownerSub),
		typeIds.length === 0
			? []
			: db
					.select()
					.from(pinnedBrand)
					.where(
						and(
							eq(pinnedBrand.ownerSub, ownerSub),
							inArray(pinnedBrand.productTypeId, typeIds),
						),
					),
		typeIds.length === 0
			? []
			: db.select().from(productType).where(inArray(productType.id, typeIds)),
	]);
	const rows = await loadOfferRows(db, {
		asOf: today,
		validOn: list.date,
		typeIds,
		chainIds: [...new Set(stores.map((s) => s.chainId))],
	});
	const found = offers({
		items: list.items.map((i) => ({
			productTypeId: i.type.id,
			quantity: i.quantity,
		})),
		stores: stores.map((s) => ({ storeId: s.id, chainId: s.chainId })),
		types: types.map((t) => ({
			id: t.id,
			unit: t.unit,
			bandMin: Number(t.bandMin),
			bandMax: Number(t.bandMax),
		})),
		rows,
		heldChains: new Set(held),
		pins: new Map(pins.map((p) => [p.productTypeId, p.brand])),
	});
	const result = split({
		country: list.country,
		tripDate: list.date,
		maxStores: settings.maxStores,
		minSavingMinor: settings.minSavingMinor,
		stores: stores.map((s) => ({ storeId: s.id, name: s.name })),
		items: typeIds,
		offers: found.offers,
		noOffers: found.noOffers,
	});
	const photos = await productPhotos(db, [
		...new Set(result.stores.flatMap((st) => st.items.map((i) => i.productId))),
	]);
	return {
		trip: list.trip,
		country: list.country,
		currency: list.currency,
		types: list.items.map((i) => ({
			id: i.type.id,
			slug: i.type.slug,
			nameEn: i.type.nameEn,
			nameBg: i.type.nameBg,
			imageUrl: i.type.imageUrl,
		})),
		myStores: stores.map((s) => ({ id: s.id, name: s.name, chain: s.chain })),
		split: result,
		productPhotos: Object.fromEntries(photos),
	};
}

/** The Split for a Country without making a Trip or a snapshot (agents). */
export async function splitForCountry(
	db: Db,
	ownerSub: string,
	opts: { country?: string | undefined; now?: Date } = {},
): Promise<SplitView> {
	const list = await getDueList(db, ownerSub, {
		country: opts.country,
		create: false,
		...(opts.now ? { now: opts.now } : {}),
	});
	return computeSplit(db, ownerSub, list, opts);
}

/** The Split of the Shopper's open Trip, read without writing anything (`getSplit`). */
export async function splitForTrip(
	db: Db,
	ownerSub: string,
	tripId: string,
	opts: { now?: Date } = {},
): Promise<SplitView> {
	const notFound = () => new ApiError(404, "not_found", "no such open Trip");
	if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw notFound();
	const [owned] = await db
		.select()
		.from(trip)
		.where(
			and(
				eq(trip.id, tripId),
				eq(trip.ownerSub, ownerSub),
				eq(trip.status, "open"),
			),
		);
	if (!owned) throw notFound();
	const list = await getDueList(db, ownerSub, {
		country: owned.countryCode,
		...(opts.now ? { now: opts.now } : {}),
	});
	if (list.trip?.id !== owned.id) throw notFound();
	return computeSplit(db, ownerSub, list, opts);
}

/**
 * One opening of the Split page (`openSplit`, sent once when the page
 * mounts): keeps the Trip's latest Split as its snapshot (one row per Trip,
 * replaced) and tracks `split.opened`. Refetches read through
 * `splitForTrip`, so they neither write nor count as openings.
 */
export async function openSplit(
	db: Db,
	ownerSub: string,
	tripId: string,
	opts: { now?: Date; track?: (event: TrackParams) => void } = {},
): Promise<SplitView> {
	const view = await splitForTrip(db, ownerSub, tripId, opts);
	await db
		.insert(splitSnapshot)
		.values({ tripId, result: view.split })
		.onConflictDoUpdate({
			target: splitSnapshot.tripId,
			set: { result: view.split, computedAt: new Date() },
		});
	(opts.track ?? sendEvent)({
		event: "split.opened",
		userId: ownerSub,
		properties: {
			trip_id: tripId,
			country: view.country,
			stores: view.split.stores.length,
			saving_minor: view.split.savingMinor,
		},
	});
	return view;
}
