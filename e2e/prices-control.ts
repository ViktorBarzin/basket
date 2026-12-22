/**
 * Price data for e2e/prices.spec.ts, written straight into the stack's
 * database (Bun), as collection runs would leave it: UK Chains for
 * "semi-skimmed milk, 2 pints", a Sofia Store for "fresh milk 3%, 1 L", and
 * one blocked Source. `ageSource` moves a Source's last runs and sightings
 * back, so its Prices go stale.
 */
import type { SQL } from "bun";
import { and, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { addDays, todayIn } from "../src/lib/dates";
import * as schema from "../src/server/db/schema.server";
import { chainIdBySlug, sourceIdBySlug } from "../src/server/db/seed.server";
import { E2E_PHOTO_HOST } from "./fixtures";

const { price, product, productType, run, source, store } = schema;

export interface PriceFixture {
	ukMilkTypeId: string;
	bgMilkTypeId: string;
	/** "flavoured milk drink, 1 L", where products.flavoured belongs. */
	flavouredTypeId: string;
	sofiaStoreId: string;
	products: Record<string, string>;
}

let seeded: PriceFixture | null = null;

/** Writes the data once per stack; later calls return the same ids. */
export async function seedPrices(client: SQL): Promise<PriceFixture> {
	if (seeded) return seeded;
	const db = drizzle({ client, schema });
	const gbToday = todayIn("Europe/London");
	const bgToday = todayIn("Europe/Sofia");

	const typeId = async (slug: string) => {
		const [row] = await db
			.select({ id: productType.id })
			.from(productType)
			.where(eq(productType.slug, slug));
		if (!row) throw new Error(`no type ${slug}`);
		return row.id;
	};
	const ukMilkTypeId = await typeId("semi-skimmed-milk-2-pints");
	const bgMilkTypeId = await typeId("fresh-milk-3-1l");

	const okRun = async (
		slug: string,
		forDate: string,
		coverage: "partial" | "snapshot",
	) =>
		db.insert(run).values({
			sourceId: await sourceIdBySlug(db, slug),
			coverage,
			forDate,
			outcome: "ok",
			finishedAt: new Date(),
			pricesSeen: 3,
			requestsByStatus: { "200": 3 },
		});
	for (const slug of [
		"asda-algolia",
		"aldi-search",
		"tesco-xapi",
		"waitrose-content",
		"glovo-kaufland",
		"ebag",
	])
		await okRun(
			slug,
			slug === "glovo-kaufland" || slug === "ebag" ? bgToday : gbToday,
			"partial",
		);
	await okRun("kzp-file", bgToday, "snapshot");
	await db.insert(run).values({
		sourceId: await sourceIdBySlug(db, "sainsburys-api"),
		coverage: "partial",
		forDate: gbToday,
		outcome: "blocked",
		finishedAt: new Date(),
		requestsByStatus: { "403": 1 },
		stopStatus: 403,
		stopReason: "http_403",
	});

	const products: Record<string, string> = {};
	const addProduct = async (
		key: string,
		country: "GB" | "BG",
		chainSlug: string,
		name: string,
		ml: number | null,
		productTypeId: string,
		imageUrl: string | null = null,
	) => {
		const [row] = await db
			.insert(product)
			.values({
				chainId: await chainIdBySlug(db, country, chainSlug),
				code: `e2e-${key}`,
				name,
				sizeQuantity: ml,
				sizeUnit: ml === null ? null : "ml",
				productTypeId,
				typeSource: "claude",
				imageUrl,
			})
			.returning({ id: product.id });
		if (!row) throw new Error(`no product ${key}`);
		products[key] = row.id;
		return row.id;
	};
	const addPrice = async (opts: {
		productId: string;
		sourceSlug: string;
		amountMinor: number;
		kind?: "shelf" | "promo" | "card";
		storeId?: string;
		seenFrom: string;
		seenTo?: string;
		lastSeenOn: string;
		mayIncludeCard?: boolean;
	}) =>
		db.insert(price).values({
			productId: opts.productId,
			sourceId: await sourceIdBySlug(db, opts.sourceSlug),
			storeId: opts.storeId ?? null,
			kind: opts.kind ?? "shelf",
			amountMinor: opts.amountMinor,
			mayIncludeCard: opts.mayIncludeCard ?? false,
			seenFrom: opts.seenFrom,
			seenTo: opts.seenTo ?? null,
			lastSeenOn: opts.lastSeenOn,
		});

	const gbFrom = addDays(gbToday, -20);
	// A 4 pint and a 1 pint bottle in the band: ranked per litre.
	const asda4 = await addProduct(
		"asda-4pt",
		"GB",
		"asda",
		"ASDA Semi Skimmed Milk 4 Pints",
		2272,
		ukMilkTypeId,
		// product.photo: e2e/fixtures.ts serves every photo on this host.
		`${E2E_PHOTO_HOST}/asda-4pt.png`,
	);
	await addPrice({
		productId: asda4,
		sourceSlug: "asda-algolia",
		amountMinor: 165,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	const aldi1 = await addProduct(
		"aldi-1pt",
		"GB",
		"aldi",
		"Cowbelle Semi Skimmed Milk 1 Pint",
		568,
		ukMilkTypeId,
	);
	await addPrice({
		productId: aldi1,
		sourceSlug: "aldi-search",
		amountMinor: 65,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	// Tesco: a Shelf price with a Clubcard price beside it, and an older interval.
	const tesco2 = await addProduct(
		"tesco-2pt",
		"GB",
		"tesco",
		"Tesco British Semi Skimmed Milk 2 Pints",
		1136,
		ukMilkTypeId,
		`${E2E_PHOTO_HOST}/tesco-2pt.png`,
	);
	await addPrice({
		productId: tesco2,
		sourceSlug: "tesco-xapi",
		amountMinor: 139,
		seenFrom: addDays(gbToday, -40),
		seenTo: addDays(gbFrom, -1),
		lastSeenOn: addDays(gbFrom, -1),
	});
	await addPrice({
		productId: tesco2,
		sourceSlug: "tesco-xapi",
		amountMinor: 145,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	await addPrice({
		productId: tesco2,
		sourceSlug: "tesco-xapi",
		kind: "card",
		amountMinor: 125,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	const tescoOrganic = await addProduct(
		"tesco-organic",
		"GB",
		"tesco",
		"Tesco Organic Semi Skimmed Milk 2 Pints",
		1136,
		ukMilkTypeId,
	);
	await addPrice({
		productId: tescoOrganic,
		sourceSlug: "tesco-xapi",
		amountMinor: 175,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	// Outside the band (6 pints = 3,408 ml).
	const asda6 = await addProduct(
		"asda-6pt",
		"GB",
		"asda",
		"ASDA Semi Skimmed Milk 6 Pints",
		3408,
		ukMilkTypeId,
	);
	await addPrice({
		productId: asda6,
		sourceSlug: "asda-algolia",
		amountMinor: 230,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	// Waitrose goes stale in the stale test.
	const waitrose = await addProduct(
		"waitrose-2pt",
		"GB",
		"waitrose",
		"Waitrose Essential Semi Skimmed Milk 2 Pints",
		1136,
		ukMilkTypeId,
	);
	await addPrice({
		productId: waitrose,
		sourceSlug: "waitrose-content",
		amountMinor: 150,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});

	// Sofia: a Kaufland Store with gov-file Shelf and Promo prices and a Glovo
	// Online price for the same Product, and a Product only eBag sells.
	const [sofia] = await db
		.insert(store)
		.values({
			chainId: await chainIdBySlug(db, "BG", "kaufland"),
			name: "Кауфланд София Младост",
			externalKey: "e2e Кауфланд София Младост",
			settlementCode: "68134",
			city: "София",
			address: "бул. Александър Малинов 1",
		})
		.returning({ id: store.id });
	if (!sofia) throw new Error("no store");
	const bgFrom = addDays(bgToday, -20);
	const kaufland = await addProduct(
		"kaufland-milk",
		"BG",
		"kaufland",
		"Прясно мляко Верея 3% 1 л",
		1000,
		bgMilkTypeId,
	);
	await addPrice({
		productId: kaufland,
		sourceSlug: "kzp-file",
		storeId: sofia.id,
		amountMinor: 189,
		seenFrom: bgFrom,
		lastSeenOn: bgToday,
	});
	await addPrice({
		productId: kaufland,
		sourceSlug: "kzp-file",
		storeId: sofia.id,
		kind: "promo",
		amountMinor: 159,
		mayIncludeCard: true,
		seenFrom: bgFrom,
		lastSeenOn: bgToday,
	});
	await addPrice({
		productId: kaufland,
		sourceSlug: "glovo-kaufland",
		amountMinor: 149,
		seenFrom: bgFrom,
		lastSeenOn: bgToday,
	});
	const ebag = await addProduct(
		"ebag-milk",
		"BG",
		"ebag",
		"Прясно мляко Олимпус 3% 1 л",
		1000,
		bgMilkTypeId,
	);
	await addPrice({
		productId: ebag,
		sourceSlug: "ebag",
		amountMinor: 229,
		seenFrom: bgFrom,
		lastSeenOn: bgToday,
	});

	// type.shopper-corrects: a flavoured milk filed under semi-skimmed milk,
	// and the type it belongs in. An unpriced Ocado Product puts that type on
	// the GB list, so the type search finds it.
	const [flavouredType] = await db
		.insert(productType)
		.values({
			slug: "e2e-flavoured-milk-drink-1-l",
			nameEn: "flavoured milk drink, 1 L",
			nameBg: "ароматизирана млечна напитка, 1 л",
			unit: "ml",
			bandMin: 750,
			bandMax: 1250,
			origin: "seed",
		})
		.returning({ id: productType.id });
	if (!flavouredType) throw new Error("no flavoured type");
	const flavoured = await addProduct(
		"flavoured",
		"GB",
		"asda",
		"Yazoo Strawberry Milk Drink 1L",
		1000,
		ukMilkTypeId,
	);
	await addPrice({
		productId: flavoured,
		sourceSlug: "asda-algolia",
		amountMinor: 180,
		seenFrom: gbFrom,
		lastSeenOn: gbToday,
	});
	await addProduct(
		"ocado-flavoured",
		"GB",
		"ocado",
		"Frijj Chocolate Milkshake 1L",
		1000,
		flavouredType.id,
	);

	seeded = {
		ukMilkTypeId,
		bgMilkTypeId,
		flavouredTypeId: flavouredType.id,
		sofiaStoreId: sofia.id,
		products,
	};
	return seeded;
}

/**
 * Moves a Source's runs and its open Prices' last sightings `days` back,
 * as if it had collected nothing since (fresh.stale-after-limit).
 */
export async function ageSource(
	client: SQL,
	slug: string,
	days: number,
): Promise<void> {
	const db = drizzle({ client, schema });
	const [row] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, slug));
	if (!row) throw new Error(`no source ${slug}`);
	await db
		.update(run)
		.set({
			forDate: sql`${run.forDate} - ${days}::int`,
			finishedAt: sql`${run.finishedAt} - make_interval(days => ${days}::int)`,
		})
		.where(eq(run.sourceId, row.id));
	await db
		.update(price)
		.set({ lastSeenOn: sql`${price.lastSeenOn} - ${days}::int` })
		.where(and(eq(price.sourceId, row.id), isNull(price.seenTo)));
}
