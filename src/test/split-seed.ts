/**
 * Split test data (003 tasks T006), for DB tests and `e2e/stack.ts`. Shared
 * Prices once per database: three London Stores (Tesco, Aldi, Sainsbury's)
 * whose Online prices for 15 Product types are the costs of hand-worked case
 * 01, a Tesco Clubcard price (t09), a Sainsbury's Nectar price (t13), a
 * Tesco Receipt price (t10), two coffee brands, and two Sofia Stores. Per Shopper: an open
 * London Trip whose Due list is those 15 types plus tea bags, which no
 * Store prices; My stores and a Clubcard when asked.
 *
 * Case 01 with the Clubcard held: Tesco pays 330 for t09 instead of 350,
 * so Tesco alone is 3385, the Split is 1985 + 868 = 2853 and the Saving 532.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";

import { addDays, todayIn } from "#/lib/dates";
import {
	chain,
	dueEdit,
	loyaltyCard,
	myStore,
	price,
	product,
	productType,
	source,
	store,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";
import { ensureTrip } from "#/server/due/list.server";

/** Case 01's t01 to t15, in order. None of them is priced by the other e2e fixtures. */
export const SPLIT_TYPES = [
	"whole-chicken-1-5kg",
	"beef-mince-500g",
	"pork-sausages-6",
	"smoked-back-bacon-300g",
	"tuna-chunks-tin",
	"baked-beans-415g",
	"chopped-tomatoes-400g",
	"pasta-500g",
	"basmati-rice-1kg",
	"porridge-oats-1kg",
	"cornflakes-500g",
	"granulated-sugar-1kg",
	"vegetable-oil-1l",
	"peanut-butter-340g",
	"strawberry-jam-340g",
] as const;
/** On every seeded Due list; no Store prices it. */
export const UNPRICED_TYPE = "tea-bags-80";
/** Sold as two brands at Tesco and Aldi, for the Pinned brand. */
export const COFFEE_TYPE = "ground-coffee-227g";

const LONDON = {
	A: {
		chain: "tesco",
		source: "tesco-xapi",
		name: "Tesco Express Shoreditch",
		brand: "Tesco",
	},
	B: {
		chain: "aldi",
		source: "aldi-search",
		name: "Aldi Hackney Road",
		brand: "Everyday Essentials",
	},
	C: {
		chain: "sainsburys",
		source: "sainsburys-api",
		name: "Sainsbury's Dalston",
		brand: "Sainsbury's",
	},
} as const;
type Letter = keyof typeof LONDON;

const SOFIA = [
	{ chain: "kaufland", name: "Kaufland Sofia Mladost E2E", key: "kaufland" },
	{ chain: "lidl", name: "Lidl Sofia Lyulin E2E", key: "lidl" },
] as const;

const Case01 = z.object({
	costs: z.record(z.string(), z.record(z.string(), z.number())),
});

function case01Costs(): Record<string, Record<string, number>> {
	const file = resolve(
		import.meta.dir,
		"../lib/split-cases/01-fifteen-types-three-stores.json",
	);
	return Case01.parse(JSON.parse(readFileSync(file, "utf8"))).costs;
}

export interface SplitPrices {
	gbToday: string;
	typeIds: Record<string, string>;
	stores: Record<Letter, string> & { sofiaKaufland: string; sofiaLidl: string };
	chains: Record<Letter, string>;
}

export interface SplitSeed extends SplitPrices {
	ownerSub: string;
	tripId: string;
	tripDate: string;
}

async function one<T>(rows: Promise<T[]>, what: string): Promise<T> {
	const [row] = await rows;
	if (!row) throw new Error(`split seed: no ${what}`);
	return row;
}

async function findOrMakeStore(
	db: Db,
	values: typeof store.$inferInsert,
): Promise<string> {
	const [found] = await db
		.select({ id: store.id })
		.from(store)
		.where(and(eq(store.chainId, values.chainId), eq(store.name, values.name)));
	if (found) return found.id;
	return (
		await one(
			db.insert(store).values(values).returning({ id: store.id }),
			"store",
		)
	).id;
}

async function findOrMakeProduct(
	db: Db,
	values: typeof product.$inferInsert,
): Promise<{ id: string; made: boolean }> {
	const [found] = await db
		.select({ id: product.id })
		.from(product)
		.where(
			and(eq(product.chainId, values.chainId), eq(product.code, values.code)),
		);
	if (found) return { id: found.id, made: false };
	const made = await one(
		db.insert(product).values(values).returning({ id: product.id }),
		"product",
	);
	return { id: made.id, made: true };
}

/** The shared Stores, Products and Prices; safe to call again on the same database. */
export async function seedSplitPrices(
	db: Db,
	now?: Date,
): Promise<SplitPrices> {
	const gbToday = todayIn("Europe/London", now);
	const seenFrom = addDays(gbToday, -10);
	const typeRows = await db
		.select({
			id: productType.id,
			slug: productType.slug,
			nameEn: productType.nameEn,
			unit: productType.unit,
			bandMin: productType.bandMin,
		})
		.from(productType);
	const typeOf = (slug: string) => {
		const t = typeRows.find((x) => x.slug === slug);
		if (!t) throw new Error(`split seed: no Product type ${slug}`);
		return t;
	};
	const sourceId = async (slug: string) =>
		(
			await one(
				db.select({ id: source.id }).from(source).where(eq(source.slug, slug)),
				`Source ${slug}`,
			)
		).id;
	const chainId = async (country: "GB" | "BG", slug: string) =>
		(
			await one(
				db
					.select({ id: chain.id })
					.from(chain)
					.where(and(eq(chain.countryCode, country), eq(chain.slug, slug))),
				`Chain ${slug}`,
			)
		).id;

	const chains = {} as Record<Letter, string>;
	const stores = {} as SplitPrices["stores"];
	for (const letter of ["A", "B", "C"] as const) {
		const spec = LONDON[letter];
		chains[letter] = await chainId("GB", spec.chain);
		stores[letter] = await findOrMakeStore(db, {
			chainId: chains[letter],
			name: spec.name,
			address: `${letter === "A" ? 12 : letter === "B" ? 40 : 7} High Street`,
			city: "London",
		});
	}
	for (const s of SOFIA) {
		const id = await findOrMakeStore(db, {
			chainId: await chainId("BG", s.chain),
			name: s.name,
			city: "София",
			settlementCode: "68134",
			externalKey: s.name,
		});
		if (s.key === "kaufland") stores.sofiaKaufland = id;
		else stores.sofiaLidl = id;
	}

	const addPrice = async (
		productId: string,
		sourceSlug: string,
		amountMinor: number,
		kind: "shelf" | "promo" | "card" = "shelf",
		storeId: string | null = null,
	) =>
		db.insert(price).values({
			productId,
			sourceId: await sourceId(sourceSlug),
			storeId,
			kind,
			amountMinor,
			seenFrom,
			lastSeenOn: gbToday,
		});

	const costs = case01Costs();
	const typeIds: Record<string, string> = {};
	for (const [n, slug] of SPLIT_TYPES.entries()) {
		const type = typeOf(slug);
		typeIds[slug] = type.id;
		const key = `t${String(n + 1).padStart(2, "0")}`;
		for (const letter of ["A", "B", "C"] as const) {
			const amount = costs[key]?.[letter];
			if (amount === undefined) continue;
			const made = await findOrMakeProduct(db, {
				chainId: chains[letter],
				code: `split-${slug}`,
				name: `${LONDON[letter].brand} ${type.nameEn}`,
				brand: LONDON[letter].brand,
				sizeQuantity: Number(type.bandMin),
				sizeUnit: type.unit,
				productTypeId: type.id,
				typeSource: "rule",
			});
			if (!made.made) continue;
			await addPrice(made.id, LONDON[letter].source, amount);
			// t09 at Tesco: a Clubcard price. t10: a Receipt price at the Store,
			// at the same amount, which wins over the Online price.
			if (key === "t09" && letter === "A")
				await addPrice(made.id, "tesco-xapi", 330, "card");
			if (key === "t10" && letter === "A")
				await addPrice(made.id, "receipts-gb", amount, "shelf", stores.A);
			// t13 at Sainsbury's: a Nectar price, used only with a Nectar card.
			if (key === "t13" && letter === "C")
				await addPrice(made.id, "sainsburys-api", 150, "card");
		}
	}
	typeIds[UNPRICED_TYPE] = typeOf(UNPRICED_TYPE).id;

	// Ground coffee: the house brand is cheaper than Lavazza at both Chains.
	const coffee = typeOf(COFFEE_TYPE);
	typeIds[COFFEE_TYPE] = coffee.id;
	const coffees = [
		{ letter: "A", brand: "Tesco", amount: 250 },
		{ letter: "A", brand: "Lavazza", amount: 450 },
		{ letter: "B", brand: "Alcafe", amount: 219 },
	] as const;
	for (const c of coffees) {
		const made = await findOrMakeProduct(db, {
			chainId: chains[c.letter],
			code: `split-coffee-${c.brand.toLowerCase()}`,
			name: `${c.brand} Ground Coffee 227g`,
			brand: c.brand,
			sizeQuantity: 227,
			sizeUnit: "g",
			productTypeId: coffee.id,
			typeSource: "rule",
		});
		if (made.made) await addPrice(made.id, LONDON[c.letter].source, c.amount);
	}
	return { gbToday, typeIds, stores, chains };
}

/**
 * Prices, then one Shopper's open London Trip with the 15 types and tea
 * bags on the Due list (as hand edits), and My stores and a Clubcard when
 * asked. `coffee` puts ground coffee on the list too.
 */
export async function seedSplit(
	db: Db,
	opts: {
		ownerSub: string;
		myStores?: Letter[];
		sofia?: boolean;
		clubcard?: boolean;
		coffee?: boolean;
		now?: Date;
	},
): Promise<SplitSeed> {
	const prices = await seedSplitPrices(db, opts.now);
	const trip = await ensureTrip(db, opts.ownerSub, "GB", prices.gbToday);
	const slugs = [
		...SPLIT_TYPES,
		UNPRICED_TYPE,
		...(opts.coffee ? [COFFEE_TYPE] : []),
	];
	for (const slug of slugs)
		await db
			.insert(dueEdit)
			.values({
				tripId: trip.id,
				productTypeId: prices.typeIds[slug] ?? "",
				action: "add",
				quantity: 1,
			})
			.onConflictDoNothing();
	const picks: string[] = [
		...(opts.myStores ?? []).map((l) => prices.stores[l]),
		...(opts.sofia
			? [prices.stores.sofiaKaufland, prices.stores.sofiaLidl]
			: []),
	];
	for (const [i, storeId] of picks.entries())
		await db
			.insert(myStore)
			.values({
				ownerSub: opts.ownerSub,
				storeId,
				addedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
			})
			.onConflictDoNothing();
	if (opts.clubcard)
		await db
			.insert(loyaltyCard)
			.values({ ownerSub: opts.ownerSub, chainId: prices.chains.A })
			.onConflictDoNothing();
	return {
		...prices,
		ownerSub: opts.ownerSub,
		tripId: trip.id,
		tripDate: trip.tripDate,
	};
}

/**
 * A big Split for the timing test (outcome.split-instant): 40 Product types
 * on one Shopper's London Due list and 20 of My stores, two per UK Chain,
 * each Chain with an Online price for every type.
 */
export async function seedSplitLoad(
	db: Db,
	ownerSub: string,
	now?: Date,
): Promise<{ tripId: string }> {
	const gbToday = todayIn("Europe/London", now);
	const types = await db
		.select()
		.from(productType)
		.orderBy(asc(productType.slug))
		.limit(40);
	const sources = (
		await db.select().from(source).where(eq(source.countryCode, "GB"))
	).filter((s) => s.chainId !== null && s.kind === "online");
	const byChain = new Map<string, string>();
	for (const s of sources) if (s.chainId) byChain.set(s.chainId, s.id);
	const chains = [...byChain.keys()].slice(0, 10);
	if (chains.length < 10)
		throw new Error("split seed: fewer than 10 UK Chains");
	const trip = await ensureTrip(db, ownerSub, "GB", gbToday);
	let n = 0;
	for (const [c, chainId] of chains.entries()) {
		for (const k of [0, 1]) {
			const storeId = await findOrMakeStore(db, {
				chainId,
				name: `Load Store ${c}-${k}`,
				city: "London",
			});
			await db
				.insert(myStore)
				.values({ ownerSub, storeId })
				.onConflictDoNothing();
		}
		for (const [t, type] of types.entries()) {
			const made = await findOrMakeProduct(db, {
				chainId,
				code: `load-${type.slug}`,
				name: `Load ${type.nameEn}`,
				sizeQuantity: Number(type.bandMin),
				sizeUnit: type.unit,
				productTypeId: type.id,
				typeSource: "rule",
			});
			n += 1;
			if (made.made)
				await db.insert(price).values({
					productId: made.id,
					sourceId: byChain.get(chainId) ?? "",
					kind: "shelf",
					// Dearer than every case 01 Price, so they never change it.
					amountMinor: 2000 + ((n * 7919 + t * 104729) % 900),
					seenFrom: addDays(gbToday, -3),
					lastSeenOn: gbToday,
				});
		}
	}
	for (const type of types)
		await db
			.insert(dueEdit)
			.values({
				tripId: trip.id,
				productTypeId: type.id,
				action: "add",
				quantity: 1,
			})
			.onConflictDoNothing();
	return { tripId: trip.id };
}
