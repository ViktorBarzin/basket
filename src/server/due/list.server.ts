/**
 * The Due list (research R8, R9; contracts/ui.md `getDueList`). For one
 * Shopper and one Country: every Product type whose Rhythm makes it due and
 * not abandoned on the Trip date, minus the Trip's `remove` edits, plus its
 * `add` edits, each in the usual size. A type with no current Price at any
 * Store of the Country shows the last price the Shopper paid and the Store,
 * marked not compared (due.uncompared-items). Rhythms read only that
 * Country's Purchases (rhythm.per-shopper-per-country), and only the
 * Shopper's own (shopper.own-data). `/api/v1/due` and the MCP tool call
 * the same function.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { addDays, isIsoDate, todayIn } from "#/lib/dates";
import { dueKeys } from "#/lib/query-keys";
import { isDue, type RhythmPurchase, rhythm } from "#/lib/rhythm";
import {
	country,
	dueEdit,
	productType,
	purchase,
	receipt,
	store,
	type Trip,
	trip,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { typePhotoById } from "../prices/photos.server";
import { realtime } from "../realtime.server";
import { topicOf } from "../receipts/common.server";

export type DueCountry = "GB" | "BG";
export const DEFAULT_COUNTRY: DueCountry = "GB";

export interface DueItem {
	type: {
		id: string;
		slug: string;
		nameEn: string;
		nameBg: string;
		unit: "g" | "ml" | "piece";
		/** explore.photos: the photo of its cheapest fresh Product in the Country. */
		imageUrl: string | null;
	};
	/** The usual pack size in the type's unit; null when no size is known. */
	usualSize: number | null;
	/** Packs to buy: 1, or the quantity the Shopper added. */
	quantity: number;
	/** From the Rhythm; null for a type the Shopper added that has none. */
	nextDue: string | null;
	/** Why it is on the list. */
	reason: "rhythm" | "added";
	/** The last price paid per pack and where; only when not compared. */
	lastPaid: {
		amountMinor: number;
		day: string;
		store: { id: string; name: string };
	} | null;
	/** Some source has a current Price for the type in this Country. */
	compared: boolean;
}

export interface DueList {
	/** The open Trip; null only when reading without creating one (agents). */
	trip: { id: string; date: string } | null;
	country: DueCountry;
	currency: string;
	/** The Trip date, or today when there is no Trip. */
	date: string;
	items: DueItem[];
}

function asCountry(code: string | null | undefined): DueCountry | null {
	return code === "GB" || code === "BG" ? code : null;
}

/** The Country of the Shopper's latest confirmed Receipt (due.country-of-trip). */
export async function latestCountry(
	db: Db | Tx,
	ownerSub: string,
): Promise<DueCountry> {
	const [row] = await db
		.select({ countryCode: receipt.countryCode })
		.from(receipt)
		.where(
			and(
				eq(receipt.ownerSub, ownerSub),
				eq(receipt.status, "confirmed"),
				isNotNull(receipt.countryCode),
			),
		)
		.orderBy(desc(receipt.purchasedAt), desc(receipt.confirmedAt))
		.limit(1);
	return asCountry(row?.countryCode) ?? DEFAULT_COUNTRY;
}

async function openTrip(
	db: Db | Tx,
	ownerSub: string,
	countryCode: DueCountry,
): Promise<Trip | null> {
	const [row] = await db
		.select()
		.from(trip)
		.where(
			and(
				eq(trip.ownerSub, ownerSub),
				eq(trip.countryCode, countryCode),
				eq(trip.status, "open"),
			),
		);
	return row ?? null;
}

/** The open Trip of the Country, made today when there is none (research R9). */
export async function ensureTrip(
	db: Db | Tx,
	ownerSub: string,
	countryCode: DueCountry,
	today: string,
): Promise<Trip> {
	const found = await openTrip(db, ownerSub, countryCode);
	if (found) return found;
	await db
		.insert(trip)
		.values({ ownerSub, countryCode, tripDate: today })
		.onConflictDoNothing();
	const made = await openTrip(db, ownerSub, countryCode);
	if (!made) throw new Error("no open Trip after insert");
	return made;
}

export async function getDueList(
	db: Db,
	ownerSub: string,
	opts: { country?: string | undefined; create?: boolean; now?: Date } = {},
): Promise<DueList> {
	const code = asCountry(opts.country) ?? (await latestCountry(db, ownerSub));
	const [home] = await db.select().from(country).where(eq(country.code, code));
	if (!home) throw new ApiError(404, "not_found", `no Country ${code}`);
	const today = todayIn(home.timeZone, opts.now);
	const current =
		opts.create === false
			? await openTrip(db, ownerSub, code)
			: await ensureTrip(db, ownerSub, code, today);
	const date = current?.tripDate ?? today;

	const bought = await db
		.select()
		.from(purchase)
		.where(
			and(eq(purchase.ownerSub, ownerSub), eq(purchase.countryCode, code)),
		);
	const byType = new Map<string, typeof bought>();
	for (const p of bought) {
		const list = byType.get(p.productTypeId) ?? [];
		list.push(p);
		byType.set(p.productTypeId, list);
	}

	const edits = current
		? await db.select().from(dueEdit).where(eq(dueEdit.tripId, current.id))
		: [];
	const removed = new Set(
		edits.filter((e) => e.action === "remove").map((e) => e.productTypeId),
	);
	const added = new Map(
		edits
			.filter((e) => e.action === "add")
			.map((e) => [e.productTypeId, e.quantity ?? 1]),
	);

	const wanted = new Map<
		string,
		{
			usualSize: number | null;
			nextDue: string | null;
			reason: DueItem["reason"];
			quantity: number;
		}
	>();
	for (const [typeId, list] of byType) {
		const r = rhythm(
			list.map(
				(p): RhythmPurchase => ({
					day: p.purchasedOn,
					packs: Number(p.packs),
					size: p.sizeInTypeUnit === null ? null : Number(p.sizeInTypeUnit),
				}),
			),
		);
		if (r && isDue(r, date) && !removed.has(typeId))
			wanted.set(typeId, {
				usualSize: r.usualSize,
				nextDue: r.nextDue,
				reason: "rhythm",
				quantity: 1,
			});
	}
	for (const [typeId, quantity] of added) {
		const due = wanted.get(typeId);
		const r = due
			? null
			: rhythm(
					(byType.get(typeId) ?? []).map((p) => ({
						day: p.purchasedOn,
						packs: Number(p.packs),
						size: p.sizeInTypeUnit === null ? null : Number(p.sizeInTypeUnit),
					})),
				);
		wanted.set(typeId, {
			usualSize: due?.usualSize ?? r?.usualSize ?? null,
			nextDue: due?.nextDue ?? r?.nextDue ?? null,
			reason: due ? "rhythm" : "added",
			quantity,
		});
	}
	const typeIds = [...wanted.keys()];
	if (typeIds.length === 0)
		return {
			trip: current ? { id: current.id, date: current.tripDate } : null,
			country: code,
			currency: home.currency,
			date,
			items: [],
		};

	const types = await db
		.select()
		.from(productType)
		.where(inArray(productType.id, typeIds));
	const priced = new Set(
		(
			(await db.execute(sql`
				select distinct p.product_type_id::text as id
				from current_price(${today}::date, ${date}::date) cp
				join product p on p.id = cp.product_id
				where cp.country_code = ${code}
					and p.product_type_id in (${sql.join(
						typeIds.map((id) => sql`${id}::uuid`),
						sql`, `,
					)})`)) as unknown as { id: string }[]
		).map((r) => r.id),
	);
	const photos = await typePhotoById(db, code, typeIds);
	const storeIds = [...new Set(bought.map((p) => p.storeId))];
	const stores = new Map(
		storeIds.length === 0
			? []
			: (
					await db
						.select({ id: store.id, name: store.name })
						.from(store)
						.where(inArray(store.id, storeIds))
				).map((s) => [s.id, s]),
	);

	const items: DueItem[] = [];
	for (const t of types) {
		const w = wanted.get(t.id);
		if (!w) continue;
		const compared = priced.has(t.id);
		const last = (byType.get(t.id) ?? [])
			.slice()
			.sort((a, b) => b.purchasedOn.localeCompare(a.purchasedOn))[0];
		const lastStore = last ? stores.get(last.storeId) : undefined;
		items.push({
			type: {
				id: t.id,
				slug: t.slug,
				nameEn: t.nameEn,
				nameBg: t.nameBg,
				unit: t.unit,
				imageUrl: photos.get(t.id) ?? null,
			},
			usualSize: w.usualSize,
			quantity: w.quantity,
			nextDue: w.nextDue,
			reason: w.reason,
			lastPaid:
				!compared && last && lastStore
					? {
							amountMinor: Math.round(
								last.effectiveAmountMinor / Math.max(Number(last.packs), 1),
							),
							day: last.purchasedOn,
							store: lastStore,
						}
					: null,
			compared,
		});
	}
	items.sort(
		(a, b) =>
			(a.nextDue ?? addDays(date, 1)).localeCompare(
				b.nextDue ?? addDays(date, 1),
			) || a.type.nameEn.localeCompare(b.type.nameEn),
	);
	return {
		trip: current ? { id: current.id, date: current.tripDate } : null,
		country: code,
		currency: home.currency,
		date,
		items,
	};
}

async function ownedOpenTrip(
	tx: Tx,
	ownerSub: string,
	tripId: string,
): Promise<Trip> {
	if (!/^[0-9a-f-]{36}$/i.test(tripId))
		throw new ApiError(404, "not_found", "no such Trip");
	const [row] = await tx
		.select()
		.from(trip)
		.where(
			and(
				eq(trip.id, tripId),
				eq(trip.ownerSub, ownerSub),
				eq(trip.status, "open"),
			),
		)
		.for("update");
	if (!row) throw new ApiError(404, "not_found", "no such open Trip");
	return row;
}

/** Moves the open Trip's date; the Due list follows. Returns its Country. */
export async function setTripDate(
	db: Db,
	ownerSub: string,
	tripId: string,
	date: string,
): Promise<DueCountry> {
	if (!isIsoDate(date))
		throw new ApiError(400, "invalid_date", "the date must be YYYY-MM-DD");
	return db.transaction(async (tx) => {
		const t = await ownedOpenTrip(tx, ownerSub, tripId);
		await tx.update(trip).set({ tripDate: date }).where(eq(trip.id, t.id));
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [dueKeys.all],
			source: null,
		});
		return asCountry(t.countryCode) ?? DEFAULT_COUNTRY;
	});
}

/**
 * Adds or removes a type for this Trip (due.manual-edits-kept); a later
 * edit of the same type replaces the earlier one. Returns the Trip's Country.
 */
export async function editDue(
	db: Db,
	ownerSub: string,
	edit: {
		tripId: string;
		productTypeId: string;
		action: "add" | "remove";
		quantity?: number | undefined;
	},
): Promise<DueCountry> {
	const quantity = edit.action === "add" ? (edit.quantity ?? 1) : null;
	if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1))
		throw new ApiError(400, "invalid_quantity", "quantity must be 1 or more");
	return db.transaction(async (tx) => {
		const t = await ownedOpenTrip(tx, ownerSub, edit.tripId);
		const [type] = await tx
			.select({ id: productType.id })
			.from(productType)
			.where(eq(productType.id, edit.productTypeId));
		if (!type) throw new ApiError(404, "not_found", "no such Product type");
		await tx
			.insert(dueEdit)
			.values({
				tripId: t.id,
				productTypeId: type.id,
				action: edit.action,
				quantity,
			})
			.onConflictDoUpdate({
				target: [dueEdit.tripId, dueEdit.productTypeId],
				set: { action: edit.action, quantity, createdAt: new Date() },
			});
		await realtime.publishInTx(tx, topicOf(ownerSub), {
			type: "invalidate",
			keys: [dueKeys.all],
			source: null,
		});
		return asCountry(t.countryCode) ?? DEFAULT_COUNTRY;
	});
}
