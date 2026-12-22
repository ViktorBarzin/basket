/**
 * My stores, Loyalty cards and the Split settings of one Shopper
 * (stores.pick-per-country, stores.loyalty-cards, split.max-stores-setting,
 * split.min-saving-setting; research R5). Every write runs in one
 * transaction and publishes `storeKeys` and `splitKeys` to the owner's own
 * topic. Picking a Bulgarian Store watches its settlement, so the gov file
 * keeps its Prices (001 `watchSettlement`).
 */
import { ApiError } from "@viktorbarzin/runtime";
import { and, asc, count, eq, ilike, isNotNull, or, sql } from "drizzle-orm";

import { splitKeys, storeKeys } from "#/lib/query-keys";
import {
	chain,
	country,
	loyaltyCard,
	myStore,
	shopperCountrySetting,
	shopperSettings,
	store,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { realtime } from "../realtime.server";
import { topicOf } from "../receipts/common.server";
import {
	type JobQueue,
	watchSettlement,
} from "../sources/kzp-file/watch.server";

export type StoreCountry = "GB" | "BG";

/** At most 20 of My stores per Country, so the Split's search stays exhaustive (research R2). */
export const MAX_MY_STORES = 20;
export const DEFAULT_MAX_STORES = 2;
export const DEFAULT_MIN_SAVING_MINOR = 500;

export interface StoreOption {
	id: string;
	name: string;
	chain: { id: string; name: string };
	city: string;
	address: string | null;
	settlementCode: string | null;
}

export interface MyStores {
	country: StoreCountry;
	currency: string;
	stores: StoreOption[];
	cards: Array<{
		chainId: string;
		chain: string;
		cardName: string;
		held: boolean;
	}>;
	/** Chains of the Country, for the Store picker and "add a Store". */
	chains: Array<{ id: string; name: string }>;
	maxStores: number;
	minSavingMinor: number;
}

async function publish(tx: Tx, ownerSub: string): Promise<void> {
	await realtime.publishInTx(tx, topicOf(ownerSub), {
		type: "invalidate",
		keys: [storeKeys.all, splitKeys.all],
		source: null,
	});
}

const storeColumns = {
	id: store.id,
	name: store.name,
	chainId: chain.id,
	chainName: chain.name,
	city: store.city,
	address: store.address,
	settlementCode: store.settlementCode,
};

function toOption(r: {
	id: string;
	name: string;
	chainId: string;
	chainName: string;
	city: string;
	address: string | null;
	settlementCode: string | null;
}): StoreOption {
	return {
		id: r.id,
		name: r.name,
		chain: { id: r.chainId, name: r.chainName },
		city: r.city,
		address: r.address,
		settlementCode: r.settlementCode,
	};
}

/** N and the Minimum saving of one Country, with the defaults when unset. */
export async function splitSettings(
	db: Db | Tx,
	ownerSub: string,
	countryCode: string,
): Promise<{ maxStores: number; minSavingMinor: number }> {
	const [settings] = await db
		.select({ maxStores: shopperSettings.maxStores })
		.from(shopperSettings)
		.where(eq(shopperSettings.sub, ownerSub));
	const [perCountry] = await db
		.select({ minSavingMinor: shopperCountrySetting.minSavingMinor })
		.from(shopperCountrySetting)
		.where(
			and(
				eq(shopperCountrySetting.ownerSub, ownerSub),
				eq(shopperCountrySetting.countryCode, countryCode),
			),
		);
	return {
		maxStores: settings?.maxStores ?? DEFAULT_MAX_STORES,
		minSavingMinor: perCountry?.minSavingMinor ?? DEFAULT_MIN_SAVING_MINOR,
	};
}

/** The Chains whose Loyalty card the Shopper holds. */
export async function heldChainIds(
	db: Db | Tx,
	ownerSub: string,
): Promise<string[]> {
	const rows = await db
		.select({ chainId: loyaltyCard.chainId })
		.from(loyaltyCard)
		.where(eq(loyaltyCard.ownerSub, ownerSub));
	return rows.map((r) => r.chainId);
}

async function currencyOf(db: Db | Tx, code: StoreCountry): Promise<string> {
	const [row] = await db
		.select({ currency: country.currency })
		.from(country)
		.where(eq(country.code, code));
	if (!row) throw new ApiError(404, "not_found", `no Country ${code}`);
	return row.currency;
}

export async function listMyStores(
	db: Db,
	ownerSub: string,
	countryCode: StoreCountry,
): Promise<MyStores> {
	const [currency, mine, chains, held, settings] = await Promise.all([
		currencyOf(db, countryCode),
		db
			.select(storeColumns)
			.from(myStore)
			.innerJoin(store, eq(store.id, myStore.storeId))
			.innerJoin(chain, eq(chain.id, store.chainId))
			.where(
				and(eq(myStore.ownerSub, ownerSub), eq(chain.countryCode, countryCode)),
			)
			.orderBy(asc(myStore.addedAt), asc(store.id)),
		db
			.select({
				id: chain.id,
				name: chain.name,
				cardName: chain.loyaltyCardName,
			})
			.from(chain)
			.where(eq(chain.countryCode, countryCode))
			.orderBy(asc(chain.name)),
		heldChainIds(db, ownerSub),
		splitSettings(db, ownerSub, countryCode),
	]);
	const heldSet = new Set(held);
	return {
		country: countryCode,
		currency,
		stores: mine.map(toOption),
		cards: chains.flatMap((c) =>
			c.cardName
				? [
						{
							chainId: c.id,
							chain: c.name,
							cardName: c.cardName,
							held: heldSet.has(c.id),
						},
					]
				: [],
		),
		chains: chains.map((c) => ({ id: c.id, name: c.name })),
		...settings,
	};
}

/** Settlements with Stores, for the Bulgarian picker: EKATTE code and town. */
export async function listSettlements(
	db: Db,
	countryCode: StoreCountry,
): Promise<Array<{ code: string; city: string; stores: number }>> {
	const rows = await db
		.select({
			code: store.settlementCode,
			city: sql<string>`min(${store.city})`,
			stores: count(),
		})
		.from(store)
		.innerJoin(chain, eq(chain.id, store.chainId))
		.where(
			and(eq(chain.countryCode, countryCode), isNotNull(store.settlementCode)),
		)
		.groupBy(store.settlementCode)
		.orderBy(sql`count(*) desc`, asc(sql`min(${store.city})`))
		.limit(300);
	return rows.flatMap((r) =>
		r.code ? [{ code: r.code, city: r.city, stores: Number(r.stores) }] : [],
	);
}

/** Stores Basket knows in a Country, by Chain, settlement and text. */
export async function searchStores(
	db: Db,
	filter: {
		country: StoreCountry;
		chainId?: string | undefined;
		settlement?: string | undefined;
		q?: string | undefined;
	},
): Promise<StoreOption[]> {
	const text = filter.q?.trim();
	const like = text ? `%${text.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
	const rows = await db
		.select(storeColumns)
		.from(store)
		.innerJoin(chain, eq(chain.id, store.chainId))
		.where(
			and(
				eq(chain.countryCode, filter.country),
				filter.chainId ? eq(chain.id, filter.chainId) : undefined,
				filter.settlement
					? eq(store.settlementCode, filter.settlement)
					: undefined,
				like
					? or(
							ilike(store.name, like),
							ilike(store.address, like),
							ilike(store.city, like),
							ilike(chain.name, like),
						)
					: undefined,
			),
		)
		.orderBy(asc(chain.name), asc(store.name))
		.limit(50);
	return rows.map(toOption);
}

async function storeById(
	db: Db | Tx,
	storeId: string,
): Promise<{ id: string; countryCode: string; settlementCode: string | null }> {
	if (!/^[0-9a-f-]{36}$/i.test(storeId))
		throw new ApiError(404, "not_found", "no such Store");
	const [row] = await db
		.select({
			id: store.id,
			countryCode: chain.countryCode,
			settlementCode: store.settlementCode,
		})
		.from(store)
		.innerJoin(chain, eq(chain.id, store.chainId))
		.where(eq(store.id, storeId));
	if (!row) throw new ApiError(404, "not_found", "no such Store");
	return row;
}

async function addInTx(
	tx: Tx,
	ownerSub: string,
	picked: { id: string; countryCode: string },
): Promise<void> {
	const [already] = await tx
		.select({ storeId: myStore.storeId })
		.from(myStore)
		.where(and(eq(myStore.ownerSub, ownerSub), eq(myStore.storeId, picked.id)));
	if (already) return;
	const [mine] = await tx
		.select({ n: count() })
		.from(myStore)
		.innerJoin(store, eq(store.id, myStore.storeId))
		.innerJoin(chain, eq(chain.id, store.chainId))
		.where(
			and(
				eq(myStore.ownerSub, ownerSub),
				eq(chain.countryCode, picked.countryCode),
			),
		);
	if (Number(mine?.n ?? 0) >= MAX_MY_STORES)
		throw new ApiError(
			409,
			"too_many_stores",
			`My stores holds at most ${MAX_MY_STORES} Stores per Country`,
		);
	await tx
		.insert(myStore)
		.values({ ownerSub, storeId: picked.id })
		.onConflictDoNothing();
	await publish(tx, ownerSub);
}

/** Adds a Store to My stores; a Bulgarian Store's settlement is watched. */
export async function addMyStore(
	db: Db,
	ownerSub: string,
	storeId: string,
	queue: JobQueue,
): Promise<void> {
	const picked = await storeById(db, storeId);
	await db.transaction((tx) => addInTx(tx, ownerSub, picked));
	if (picked.countryCode === "BG" && picked.settlementCode)
		await watchSettlement(db, queue, picked.settlementCode);
}

export async function removeMyStore(
	db: Db,
	ownerSub: string,
	storeId: string,
): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.delete(myStore)
			.where(and(eq(myStore.ownerSub, ownerSub), eq(myStore.storeId, storeId)));
		await publish(tx, ownerSub);
	});
}

/** Trims and folds runs of spaces, as Shoppers type a Store's name and address. */
function tidy(text: string): string {
	return text.trim().replace(/\s+/g, " ");
}

/** The same fold in SQL, lower-cased, to find a Store typed in before. */
function folded(column: typeof store.name | typeof store.address) {
	return sql`lower(btrim(regexp_replace(${column}, '[[:space:]]+', ' ', 'g')))`;
}

/**
 * A UK Store a Shopper types in (UK Stores come from Shoppers), then added
 * to My stores. A Store of the same Chain with the same name and address,
 * ignoring case and spaces, is reused, so the shared list has no twins.
 */
export async function addUkStore(
	db: Db,
	ownerSub: string,
	input: { chainId: string; name: string; address: string },
): Promise<StoreOption> {
	const name = tidy(input.name);
	const address = tidy(input.address);
	if (!name || !address)
		throw new ApiError(
			400,
			"invalid_store",
			"a Store needs a name and an address",
		);
	return db.transaction(async (tx) => {
		const [owner] = await tx
			.select({
				id: chain.id,
				name: chain.name,
				countryCode: chain.countryCode,
			})
			.from(chain)
			.where(eq(chain.id, input.chainId));
		if (!owner || owner.countryCode !== "GB")
			throw new ApiError(404, "not_found", "no such UK Chain");
		// Two Shoppers adding the same Store at once make one row.
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended(${`basket.store:${owner.id}:${name.toLowerCase()}`}, 0))`,
		);
		const [known] = await tx
			.select()
			.from(store)
			.where(
				and(
					eq(store.chainId, owner.id),
					eq(folded(store.name), name.toLowerCase()),
					eq(folded(store.address), address.toLowerCase()),
				),
			)
			.orderBy(asc(store.createdAt), asc(store.id))
			.limit(1);
		const [row] = known
			? [known]
			: await tx
					.insert(store)
					.values({
						chainId: owner.id,
						name,
						address,
						city: "London",
						addedBySub: ownerSub,
					})
					.returning();
		if (!row) throw new Error("store insert returned no row");
		await addInTx(tx, ownerSub, { id: row.id, countryCode: "GB" });
		return toOption({
			id: row.id,
			name: row.name,
			chainId: owner.id,
			chainName: owner.name,
			city: row.city,
			address: row.address,
			settlementCode: row.settlementCode,
		});
	});
}

export async function setLoyaltyCard(
	db: Db,
	ownerSub: string,
	chainId: string,
	held: boolean,
): Promise<void> {
	await db.transaction(async (tx) => {
		const [owner] = await tx
			.select({ id: chain.id, cardName: chain.loyaltyCardName })
			.from(chain)
			.where(eq(chain.id, chainId));
		if (!owner) throw new ApiError(404, "not_found", "no such Chain");
		if (!owner.cardName)
			throw new ApiError(
				400,
				"no_loyalty_card",
				"this Chain has no Loyalty card",
			);
		if (held)
			await tx
				.insert(loyaltyCard)
				.values({ ownerSub, chainId: owner.id })
				.onConflictDoNothing();
		else
			await tx
				.delete(loyaltyCard)
				.where(
					and(
						eq(loyaltyCard.ownerSub, ownerSub),
						eq(loyaltyCard.chainId, owner.id),
					),
				);
		await publish(tx, ownerSub);
	});
}

/** Sets N, and the Minimum saving of one Country. */
export async function setSplitSettings(
	db: Db,
	ownerSub: string,
	input: {
		maxStores?: number | undefined;
		country?: StoreCountry | undefined;
		minSavingMinor?: number | undefined;
	},
): Promise<void> {
	const { maxStores, minSavingMinor } = input;
	if (
		maxStores !== undefined &&
		(!Number.isInteger(maxStores) || maxStores < 1 || maxStores > 5)
	)
		throw new ApiError(400, "invalid_setting", "N must be 1 to 5");
	if (minSavingMinor !== undefined) {
		if (!Number.isInteger(minSavingMinor) || minSavingMinor < 0)
			throw new ApiError(
				400,
				"invalid_setting",
				"the Minimum saving must be 0 or more",
			);
		if (!input.country)
			throw new ApiError(
				400,
				"invalid_setting",
				"the Minimum saving needs a Country",
			);
	}
	await db.transaction(async (tx) => {
		if (maxStores !== undefined)
			await tx
				.insert(shopperSettings)
				.values({ sub: ownerSub, maxStores })
				.onConflictDoUpdate({
					target: shopperSettings.sub,
					set: { maxStores },
				});
		if (minSavingMinor !== undefined && input.country)
			await tx
				.insert(shopperCountrySetting)
				.values({ ownerSub, countryCode: input.country, minSavingMinor })
				.onConflictDoUpdate({
					target: [
						shopperCountrySetting.ownerSub,
						shopperCountrySetting.countryCode,
					],
					set: { minSavingMinor },
				});
		await publish(tx, ownerSub);
	});
}
