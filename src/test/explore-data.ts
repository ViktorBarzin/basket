/**
 * The Explore fixture day (specs/004-explore tasks T017): Prices in the UK
 * and Sofia whose answers to the 10 set questions (src/test/questions.ts)
 * are known by hand. Holds Shelf, Promo, Card and may-include-card Prices,
 * a stale Price, a Product outside its type's size band, a Product with no
 * size, a Chain that prices under half of a Category, a leaflet Price that a
 * Chain's In-store prices shadow, and Online-only Kaufland Prices.
 *
 * Unit prices in the comments are minor units per kg, L or piece.
 */
import { eq, type SQL, sql } from "drizzle-orm";

import { addDays, todayIn } from "#/lib/dates";
import {
	chain,
	price,
	product,
	productType,
	run,
	type SizeUnit,
	source,
	store,
} from "#/server/db/schema.server";
import type { Db } from "#/server/db.server";

export interface ExploreFixture {
	/** Today in London and in Sofia. */
	gbToday: string;
	bgToday: string;
	stores: Record<"k1" | "k2" | "l1" | "b1", string>;
	productIds: Record<string, string>;
	chainIds: Record<string, string>;
}

interface P {
	key: string;
	chain: string;
	type: string | null;
	name: string;
	brand?: string;
	size?: [number, SizeUnit, number?];
}

interface PriceSpec {
	product: string;
	source: string;
	kind: "shelf" | "promo" | "card";
	amount: number;
	store?: "k1" | "k2" | "l1" | "b1";
	/** Days before today the interval opened (default 20). */
	from?: number;
	/** Days before today it closed; open when absent. */
	to?: number;
	/** Days before today it was last seen (partial Sources); default today. */
	lastSeen?: number;
	mayIncludeCard?: boolean;
	validTo?: number;
}

const GB_PRODUCTS: P[] = [
	// Dairy: milk 1.5 L, butter 0.35 kg, cheddar 0.6 kg, yoghurt 0.675 kg, eggs 9 per reference.
	{
		key: "tesco-milk",
		chain: "gb-tesco",
		type: "semi-skimmed-milk-2-pints",
		name: "Tesco Semi Skimmed Milk 2 Pints",
		brand: "Tesco",
		size: [1136, "ml"],
	},
	{
		key: "tesco-butter",
		chain: "gb-tesco",
		type: "butter-250g",
		name: "Tesco Salted Butter 250g",
		brand: "Tesco",
		size: [250, "g"],
	},
	{
		key: "tesco-butter-1kg",
		chain: "gb-tesco",
		type: "butter-250g",
		name: "Tesco Block Butter 1kg",
		brand: "Tesco",
		size: [1000, "g"],
	},
	{
		key: "tesco-cheddar",
		chain: "gb-tesco",
		type: "mature-cheddar-400g",
		name: "Tesco Mature Cheddar 400g",
		brand: "Tesco",
		size: [400, "g"],
	},
	{
		key: "tesco-yoghurt",
		chain: "gb-tesco",
		type: "greek-yoghurt-500g",
		name: "Tesco Greek Style Yoghurt 500g",
		brand: "Tesco",
		size: [500, "g"],
	},
	{
		key: "tesco-eggs",
		chain: "gb-tesco",
		type: "free-range-eggs-6",
		name: "Tesco Free Range Eggs 6",
		brand: "Tesco",
		size: [6, "piece"],
	},
	{
		key: "tesco-oj",
		chain: "gb-tesco",
		type: "orange-juice-1l",
		name: "Tesco Orange Juice 1L",
		brand: "Tesco",
		size: [1000, "ml"],
	},
	{
		key: "tesco-cola",
		chain: "gb-tesco",
		type: "cola-2l",
		name: "Tesco Cola 2L",
		brand: "Tesco",
		size: [2000, "ml"],
	},
	{
		key: "tesco-water",
		chain: "gb-tesco",
		type: "sparkling-water-2l",
		name: "Tesco Sparkling Water 2L",
		brand: "Tesco",
		size: [2000, "ml"],
	},
	{
		key: "aldi-milk",
		chain: "gb-aldi",
		type: "semi-skimmed-milk-2-pints",
		name: "Cowbelle Semi Skimmed Milk 2 Pints",
		brand: "Cowbelle",
		size: [1136, "ml"],
	},
	{
		key: "aldi-butter",
		chain: "gb-aldi",
		type: "butter-250g",
		name: "Cowbelle Butter 250g",
		brand: "Cowbelle",
		size: [250, "g"],
	},
	{
		key: "aldi-cheddar",
		chain: "gb-aldi",
		type: "mature-cheddar-400g",
		name: "Emporium Mature Cheddar 400g",
		brand: "Emporium",
		size: [400, "g"],
	},
	{
		key: "aldi-yoghurt",
		chain: "gb-aldi",
		type: "greek-yoghurt-500g",
		name: "Brooklea Greek Yoghurt 500g",
		brand: "Brooklea",
		size: [500, "g"],
	},
	{
		key: "aldi-eggs",
		chain: "gb-aldi",
		type: "free-range-eggs-6",
		name: "Aldi Free Range Eggs 6",
		brand: "Aldi",
		size: [6, "piece"],
	},
	{
		key: "aldi-eggs-loose",
		chain: "gb-aldi",
		type: "free-range-eggs-6",
		name: "Aldi Mixed Eggs",
		brand: "Aldi",
	},
	{
		key: "aldi-oj",
		chain: "gb-aldi",
		type: "orange-juice-1l",
		name: "Nature's Hart Orange Juice 1L",
		brand: "Nature's Hart",
		size: [1000, "ml"],
	},
	{
		key: "aldi-cola",
		chain: "gb-aldi",
		type: "cola-2l",
		name: "Aldi Cola 2L",
		brand: "Aldi",
		size: [2000, "ml"],
	},
	{
		key: "aldi-water",
		chain: "gb-aldi",
		type: "sparkling-water-2l",
		name: "Aldi Sparkling Water 2L",
		brand: "Aldi",
		size: [2000, "ml"],
	},
	{
		key: "lidl-milk",
		chain: "gb-lidl",
		type: "semi-skimmed-milk-2-pints",
		name: "Milbona Semi Skimmed Milk 2 Pints",
		brand: "Milbona",
		size: [1136, "ml"],
	},
	{
		key: "lidl-butter",
		chain: "gb-lidl",
		type: "butter-250g",
		name: "Lurpak Slightly Salted Butter 250g",
		brand: "Lurpak",
		size: [250, "g"],
	},
	{
		key: "lidl-cheddar",
		chain: "gb-lidl",
		type: "mature-cheddar-400g",
		name: "Valley Spire Mature Cheddar 400g",
		brand: "Valley Spire",
		size: [400, "g"],
	},
	{
		key: "lidl-yoghurt",
		chain: "gb-lidl",
		type: "greek-yoghurt-500g",
		name: "Milbona Greek Yoghurt 500g",
		brand: "Milbona",
		size: [500, "g"],
	},
	{
		key: "lidl-eggs",
		chain: "gb-lidl",
		type: "free-range-eggs-6",
		name: "Lidl Free Range Eggs 6",
		brand: "Lidl",
		size: [6, "piece"],
	},
	{
		key: "lidl-oj",
		chain: "gb-lidl",
		type: "orange-juice-1l",
		name: "Solevita Orange Juice 1L",
		brand: "Solevita",
		size: [1000, "ml"],
	},
	{
		key: "lidl-cola",
		chain: "gb-lidl",
		type: "cola-2l",
		name: "Freeway Cola 2L",
		brand: "Freeway",
		size: [2000, "ml"],
	},
	{
		key: "lidl-water",
		chain: "gb-lidl",
		type: "sparkling-water-2l",
		name: "Saskia Sparkling Water 2L",
		brand: "Saskia",
		size: [2000, "ml"],
	},
	{
		key: "asda-milk",
		chain: "gb-asda",
		type: "semi-skimmed-milk-2-pints",
		name: "Asda Semi Skimmed Milk 4 Pints",
		brand: "Asda",
		size: [2272, "ml"],
	},
	{
		key: "asda-butter",
		chain: "gb-asda",
		type: "butter-250g",
		name: "Lurpak Butter 250g",
		brand: "Lurpak",
		size: [250, "g"],
	},
	{
		key: "asda-cheddar",
		chain: "gb-asda",
		type: "mature-cheddar-400g",
		name: "Asda Mature Cheddar 400g",
		brand: "Asda",
		size: [400, "g"],
	},
	{
		key: "asda-yoghurt",
		chain: "gb-asda",
		type: "greek-yoghurt-500g",
		name: "Asda Greek Yoghurt 500g",
		brand: "Asda",
		size: [500, "g"],
	},
	{
		key: "sains-milk",
		chain: "gb-sainsburys",
		type: "semi-skimmed-milk-2-pints",
		name: "Sainsbury's Semi Skimmed Milk 2 Pints",
		brand: "Sainsbury's",
		size: [1136, "ml"],
	},
	{
		key: "sains-butter",
		chain: "gb-sainsburys",
		type: "butter-250g",
		name: "Anchor Butter 250g",
		brand: "Anchor",
		size: [250, "g"],
	},
];

const BG_PRODUCTS: P[] = [
	// Bakery: white and Dobrudzha bread 0.75 kg, rye and standard bread 0.5 kg per reference.
	{
		key: "k-white",
		chain: "bg-kaufland",
		type: "white-bread-500g-1kg",
		name: "Хляб бял 500 г",
		size: [500, "g"],
	},
	{
		key: "k-dobrudzha",
		chain: "bg-kaufland",
		type: "dobrudzha-bread-500g-1kg",
		name: "Хляб Добруджа 500 г",
		size: [500, "g"],
	},
	{
		key: "k-rye",
		chain: "bg-kaufland",
		type: "rye-bread-400-600g",
		name: "Хляб ръжен 500 г",
		size: [500, "g"],
	},
	{
		key: "k-standard",
		chain: "bg-kaufland",
		type: "standard-bread-400-600g",
		name: "Хляб типов 500 г",
		size: [500, "g"],
	},
	{
		key: "k-milk",
		chain: "bg-kaufland",
		type: "fresh-milk-3-1l",
		name: "Прясно мляко 3% 1 л",
		brand: "Верея",
		size: [1000, "ml"],
	},
	{
		key: "k-bio-milk",
		chain: "bg-kaufland",
		type: "fresh-milk-3-1l",
		name: "Био прясно мляко 3.6% 1 л",
		brand: "K-Bio",
		size: [1000, "ml"],
	},
	{
		key: "l-white",
		chain: "bg-lidl",
		type: "white-bread-500g-1kg",
		name: "Хляб бял 500 г",
		size: [500, "g"],
	},
	{
		key: "l-dobrudzha",
		chain: "bg-lidl",
		type: "dobrudzha-bread-500g-1kg",
		name: "Хляб Добруджа 500 г",
		size: [500, "g"],
	},
	{
		key: "l-rye",
		chain: "bg-lidl",
		type: "rye-bread-400-600g",
		name: "Хляб ръжен 500 г",
		size: [500, "g"],
	},
	{
		key: "l-standard",
		chain: "bg-lidl",
		type: "standard-bread-400-600g",
		name: "Хляб типов 500 г",
		size: [500, "g"],
	},
	{
		key: "l-white-offer",
		chain: "bg-lidl",
		type: "white-bread-500g-1kg",
		name: "Бял хляб промо 500 г",
		size: [500, "g"],
	},
	{
		key: "l-milk",
		chain: "bg-lidl",
		type: "fresh-milk-3-1l",
		name: "Pilos прясно мляко 3% 1 л",
		brand: "Pilos",
		size: [1000, "ml"],
	},
	{
		key: "b-white",
		chain: "bg-billa",
		type: "white-bread-500g-1kg",
		name: "Хляб бял 500 г",
		size: [500, "g"],
	},
	{
		key: "b-dobrudzha",
		chain: "bg-billa",
		type: "dobrudzha-bread-500g-1kg",
		name: "Хляб Добруджа 500 г",
		size: [500, "g"],
	},
	{
		key: "b-rye",
		chain: "bg-billa",
		type: "rye-bread-400-600g",
		name: "Хляб ръжен 500 г",
		size: [500, "g"],
	},
	{
		key: "b-standard",
		chain: "bg-billa",
		type: "standard-bread-400-600g",
		name: "Хляб типов 500 г",
		size: [500, "g"],
	},
	{
		key: "b-milk",
		chain: "bg-billa",
		type: "fresh-milk-3-1l",
		name: "Прясно мляко 3% 1 л",
		brand: "Olympus",
		size: [1000, "ml"],
	},
];

const GB_PRICES: PriceSpec[] = [
	// Tesco: milk 136.44, butter 900 (1 kg pack 700, outside the band), cheddar 875, yoghurt 280, eggs 33.33.
	{ product: "tesco-milk", source: "tesco-xapi", kind: "shelf", amount: 155 },
	{ product: "tesco-milk", source: "tesco-xapi", kind: "card", amount: 130 },
	{ product: "tesco-butter", source: "tesco-xapi", kind: "shelf", amount: 225 },
	{
		product: "tesco-butter",
		source: "tesco-xapi",
		kind: "promo",
		amount: 210,
		from: 10,
		to: 5,
	},
	{
		product: "tesco-butter-1kg",
		source: "tesco-xapi",
		kind: "shelf",
		amount: 700,
	},
	{
		product: "tesco-cheddar",
		source: "tesco-xapi",
		kind: "shelf",
		amount: 350,
	},
	{ product: "tesco-cheddar", source: "tesco-xapi", kind: "card", amount: 300 },
	{
		product: "tesco-yoghurt",
		source: "tesco-xapi",
		kind: "shelf",
		amount: 140,
	},
	{ product: "tesco-eggs", source: "tesco-xapi", kind: "shelf", amount: 200 },
	{ product: "tesco-oj", source: "tesco-xapi", kind: "shelf", amount: 180 },
	{ product: "tesco-oj", source: "tesco-xapi", kind: "card", amount: 150 },
	{ product: "tesco-cola", source: "tesco-xapi", kind: "shelf", amount: 210 },
	{ product: "tesco-water", source: "tesco-xapi", kind: "shelf", amount: 90 },
	// Aldi: milk 127.64, butter 796, cheddar 822.5 (promo 747.5), yoghurt 230, eggs 31.5.
	{ product: "aldi-milk", source: "aldi-search", kind: "shelf", amount: 145 },
	{ product: "aldi-butter", source: "aldi-search", kind: "shelf", amount: 199 },
	{
		product: "aldi-cheddar",
		source: "aldi-search",
		kind: "shelf",
		amount: 329,
	},
	{
		product: "aldi-cheddar",
		source: "aldi-search",
		kind: "promo",
		amount: 299,
		from: 3,
	},
	{
		product: "aldi-yoghurt",
		source: "aldi-search",
		kind: "shelf",
		amount: 115,
	},
	{ product: "aldi-eggs", source: "aldi-search", kind: "shelf", amount: 189 },
	{
		product: "aldi-eggs-loose",
		source: "aldi-search",
		kind: "shelf",
		amount: 30,
	},
	{ product: "aldi-oj", source: "aldi-search", kind: "shelf", amount: 165 },
	{ product: "aldi-cola", source: "aldi-search", kind: "shelf", amount: 199 },
	{ product: "aldi-water", source: "aldi-search", kind: "shelf", amount: 85 },
	// Lidl: milk 131.16, butter 820, cheddar 837.5, yoghurt 240 (promo 210), eggs 32.5.
	{ product: "lidl-milk", source: "lidl-gb", kind: "shelf", amount: 149 },
	{ product: "lidl-butter", source: "lidl-gb", kind: "shelf", amount: 205 },
	{ product: "lidl-cheddar", source: "lidl-gb", kind: "shelf", amount: 335 },
	{ product: "lidl-yoghurt", source: "lidl-gb", kind: "shelf", amount: 120 },
	{
		product: "lidl-yoghurt",
		source: "lidl-gb",
		kind: "promo",
		amount: 105,
		from: 2,
	},
	{ product: "lidl-eggs", source: "lidl-gb", kind: "shelf", amount: 195 },
	{ product: "lidl-oj", source: "lidl-gb", kind: "shelf", amount: 170 },
	{ product: "lidl-cola", source: "lidl-gb", kind: "shelf", amount: 205 },
	{ product: "lidl-water", source: "lidl-gb", kind: "shelf", amount: 80 },
	// Asda: milk 72.62, butter 920, cheddar 850, yoghurt 300; no eggs.
	{ product: "asda-milk", source: "asda-algolia", kind: "shelf", amount: 165 },
	{
		product: "asda-butter",
		source: "asda-algolia",
		kind: "shelf",
		amount: 230,
	},
	{
		product: "asda-cheddar",
		source: "asda-algolia",
		kind: "shelf",
		amount: 340,
	},
	{
		product: "asda-yoghurt",
		source: "asda-algolia",
		kind: "shelf",
		amount: 150,
	},
	// Sainsbury's: milk only fresh (1 of 5 dairy types); its butter is stale.
	{
		product: "sains-milk",
		source: "sainsburys-api",
		kind: "shelf",
		amount: 165,
	},
	{
		product: "sains-butter",
		source: "sainsburys-api",
		kind: "shelf",
		amount: 240,
		lastSeen: 10,
	},
];

const BG_PRICES: PriceSpec[] = [
	// Kaufland bakery: white 170 (K2), Dobrudzha 190, rye 240, standard 158.
	{
		product: "k-white",
		source: "kzp-file",
		kind: "shelf",
		amount: 89,
		store: "k1",
	},
	{
		product: "k-white",
		source: "kzp-file",
		kind: "shelf",
		amount: 85,
		store: "k2",
	},
	{
		product: "k-dobrudzha",
		source: "kzp-file",
		kind: "shelf",
		amount: 95,
		store: "k1",
	},
	{
		product: "k-rye",
		source: "kzp-file",
		kind: "shelf",
		amount: 120,
		store: "k1",
	},
	{
		product: "k-standard",
		source: "kzp-file",
		kind: "shelf",
		amount: 79,
		store: "k1",
	},
	{
		product: "k-milk",
		source: "kzp-file",
		kind: "shelf",
		amount: 189,
		store: "k1",
	},
	{
		product: "k-milk",
		source: "kzp-file",
		kind: "promo",
		amount: 159,
		store: "k1",
		mayIncludeCard: true,
	},
	{
		product: "k-milk",
		source: "kzp-file",
		kind: "shelf",
		amount: 179,
		store: "k2",
	},
	// Kaufland Online (Glovo): one current Price, one Online-only Product, one stale Price.
	{ product: "k-milk", source: "glovo-kaufland", kind: "shelf", amount: 195 },
	{
		product: "k-bio-milk",
		source: "glovo-kaufland",
		kind: "shelf",
		amount: 249,
		from: 4,
	},
	{
		product: "k-standard",
		source: "glovo-kaufland",
		kind: "shelf",
		amount: 99,
		lastSeen: 10,
	},
	// Lidl bakery: white 184, Dobrudzha 198, rye 230, standard 150; the leaflet's 138 is shadowed.
	{
		product: "l-white",
		source: "kzp-file",
		kind: "shelf",
		amount: 92,
		store: "l1",
	},
	{
		product: "l-dobrudzha",
		source: "kzp-file",
		kind: "shelf",
		amount: 99,
		store: "l1",
	},
	{
		product: "l-rye",
		source: "kzp-file",
		kind: "shelf",
		amount: 115,
		store: "l1",
	},
	{
		product: "l-standard",
		source: "kzp-file",
		kind: "shelf",
		amount: 75,
		store: "l1",
	},
	{
		product: "l-white-offer",
		source: "lidl-bg-offers",
		kind: "promo",
		amount: 69,
		validTo: -3,
	},
	{
		product: "l-milk",
		source: "kzp-file",
		kind: "shelf",
		amount: 175,
		store: "l1",
	},
	// Billa bakery: white 198, Dobrudzha 210, rye 250, standard 170.
	{
		product: "b-white",
		source: "kzp-file",
		kind: "shelf",
		amount: 99,
		store: "b1",
	},
	{
		product: "b-dobrudzha",
		source: "kzp-file",
		kind: "shelf",
		amount: 105,
		store: "b1",
	},
	{
		product: "b-rye",
		source: "kzp-file",
		kind: "shelf",
		amount: 125,
		store: "b1",
	},
	{
		product: "b-standard",
		source: "kzp-file",
		kind: "shelf",
		amount: 85,
		store: "b1",
	},
	{
		product: "b-milk",
		source: "kzp-file",
		kind: "shelf",
		amount: 199,
		store: "b1",
	},
];

/** Writes the fixture day into a seeded database. */
export async function buildExploreFixture(
	db: Db,
	now: Date = new Date(),
): Promise<ExploreFixture> {
	const gbToday = todayIn("Europe/London", now);
	const bgToday = todayIn("Europe/Sofia", now);
	const chains = await db.select().from(chain);
	const chainIds: Record<string, string> = {};
	for (const c of chains)
		chainIds[`${c.countryCode.toLowerCase()}-${c.slug}`] = c.id;
	const types = await db.select().from(productType);
	const typeId = (slug: string) => {
		const t = types.find((x) => x.slug === slug);
		if (!t) throw new Error(`fixture: no Product type ${slug}`);
		return t.id;
	};
	const sources = await db.select().from(source);
	const sourceId = (slug: string) => {
		const s = sources.find((x) => x.slug === slug);
		if (!s) throw new Error(`fixture: no Source ${slug}`);
		return s.id;
	};
	const chainOf = (key: string) => {
		const id = chainIds[key];
		if (!id) throw new Error(`fixture: no Chain ${key}`);
		return id;
	};

	const storeRows = await db
		.insert(store)
		.values([
			{
				chainId: chainOf("bg-kaufland"),
				name: "Kaufland Sofia Mladost",
				city: "Sofia",
				settlementCode: "68134",
				externalKey: "fixture-k1",
			},
			{
				chainId: chainOf("bg-kaufland"),
				name: "Kaufland Sofia Lyulin",
				city: "Sofia",
				settlementCode: "68134",
				externalKey: "fixture-k2",
			},
			{
				chainId: chainOf("bg-lidl"),
				name: "Lidl Sofia Center",
				city: "Sofia",
				settlementCode: "68134",
				externalKey: "fixture-l1",
			},
			{
				chainId: chainOf("bg-billa"),
				name: "Billa Sofia Lozenets",
				city: "Sofia",
				settlementCode: "68134",
				externalKey: "fixture-b1",
			},
		])
		.returning();
	const [k1, k2, l1, b1] = storeRows;
	if (!k1 || !k2 || !l1 || !b1) throw new Error("fixture: no Stores");
	const stores = { k1: k1.id, k2: k2.id, l1: l1.id, b1: b1.id };

	const productIds: Record<string, string> = {};
	for (const p of [...GB_PRODUCTS, ...BG_PRODUCTS]) {
		const [row] = await db
			.insert(product)
			.values({
				chainId: chainOf(p.chain),
				code: `fixture-${p.key}`,
				name: p.name,
				brand: p.brand ?? null,
				sizeQuantity: p.size?.[0] ?? null,
				sizeUnit: p.size?.[1] ?? null,
				packCount: p.size?.[2] ?? 1,
				productTypeId: p.type ? typeId(p.type) : null,
				typeSource: "rule",
			})
			.returning({ id: product.id });
		if (!row) throw new Error(`fixture: no Product ${p.key}`);
		productIds[p.key] = row.id;
	}

	// The gov file is a snapshot Source: its Prices are fresh while its latest ok Run is.
	await db.insert(run).values({
		sourceId: sourceId("kzp-file"),
		coverage: "snapshot",
		forDate: bgToday,
		outcome: "ok",
		finishedAt: now,
	});

	const write = async (specs: PriceSpec[], today: string) => {
		for (const spec of specs) {
			const productId = productIds[spec.product];
			if (!productId) throw new Error(`fixture: no Product ${spec.product}`);
			await db.insert(price).values({
				productId,
				storeId: spec.store ? stores[spec.store] : null,
				sourceId: sourceId(spec.source),
				kind: spec.kind,
				amountMinor: spec.amount,
				mayIncludeCard: spec.mayIncludeCard ?? false,
				validTo:
					spec.validTo === undefined ? null : addDays(today, -spec.validTo),
				seenFrom: addDays(today, -(spec.from ?? 20)),
				seenTo: spec.to === undefined ? null : addDays(today, -spec.to),
				lastSeenOn:
					spec.to === undefined
						? addDays(today, -(spec.lastSeen ?? 0))
						: addDays(today, -spec.to),
			});
		}
	};
	await write(GB_PRICES, gbToday);
	await write(BG_PRICES, bgToday);
	return { gbToday, bgToday, stores, productIds, chainIds };
}

/** The Product types and Chains the fixture uses, for tests that look them up. */
export async function typeIdBySlug(db: Db, slug: string): Promise<string> {
	const [row] = await db
		.select({ id: productType.id })
		.from(productType)
		.where(eq(productType.slug, slug));
	if (!row) throw new Error(`no Product type ${slug}`);
	return row.id;
}

export interface BulkCounts {
	bg: number;
	gb: number;
}

/**
 * The R5 bulk set (specs/004-explore tasks T017 b): about 400,000 open
 * Sofia gov-file Prices (every bulk Product in each of 200 Stores per
 * Chain) and about 20,000 open UK online Prices, written with
 * `generate_series` in a few statements. Amounts are spread so groups,
 * medians and the index have work to do; about 1 in 5 UK Prices is a
 * Promo. Every UK bulk Product has a photo address. In Sofia, as with the
 * gov file, about half have none, and those are the cheapest in each Chain,
 * so no Chain's best Product has a photo and the Product type photos
 * (explore.photos) are timed on their hardest case. Run it after
 * `buildExploreFixture`, which writes the gov file's ok Run, so the bulk
 * BG Prices are fresh.
 */
export async function buildBulkPrices(
	db: Db,
	now: Date = new Date(),
): Promise<BulkCounts> {
	const gbToday = todayIn("Europe/London", now);
	const bgToday = todayIn("Europe/Sofia", now);
	const STORES_PER_CHAIN = 200;
	const BG_PRODUCTS_PER_CHAIN = 400;
	const GB_PRODUCTS_PER_CHAIN = 2000;

	await db.execute(sql`
		insert into store (chain_id, name, city, settlement_code, external_key)
		select c.id, c.name || ' bulk ' || g, 'Sofia', '68134', 'bulk-' || g
		from chain c cross join generate_series(1, ${STORES_PER_CHAIN}) g
		where c.country_code = 'BG' and c.slug <> 'ebag'`);

	// Each bulk Product gets a Product type in turn and a size inside its band.
	const products = (country: "GB" | "BG", perChain: number, chains: SQL) => sql`
		with t as (
			select id, unit, (band_min + band_max) / 2 as size,
				row_number() over (order by slug) - 1 as i, count(*) over () as n
			from product_type
			where ${country === "GB" ? sql`uk_staple` : sql`kzp_category is not null`}
		)
		insert into product (chain_id, code, name, brand, size_quantity, size_unit,
			pack_count, product_type_id, type_source, image_url)
		select c.id, 'bulk-' || g, c.name || ' bulk product ' || g,
			'Brand ' || (g % 40), t.size, t.unit, 1, t.id, 'rule',
			case when ${country === "GB" ? sql`true` : sql`(g / t.n) % 2 = 1`}
				then 'https://cdn.test/' || c.slug || '/bulk-' || g || '.jpg' end
		from chain c
		cross join generate_series(1, ${perChain}) g
		join t on t.i = g % t.n
		where c.country_code = ${country} and ${chains}`;
	await db.execute(
		products("BG", BG_PRODUCTS_PER_CHAIN, sql`c.slug <> 'ebag'`),
	);
	await db.execute(
		products(
			"GB",
			GB_PRODUCTS_PER_CHAIN,
			sql`c.id in (select chain_id from source where country_code = 'GB'
				and chain_id is not null and kind = 'online')`,
		),
	);

	const count = async (insert: SQL): Promise<number> => {
		const [row] = (await db.execute(
			sql`with ins as (${insert} returning 1) select count(*)::int as n from ins`,
		)) as unknown as Array<{ n: number }>;
		return Number(row?.n ?? 0);
	};
	const bg = await count(sql`
		insert into price (product_id, store_id, source_id, kind, amount_minor,
			seen_from, last_seen_on)
		select pr.id, s.id, (select id from source where slug = 'kzp-file'), 'shelf',
			case when pr.image_url is null
				then 80 + (abs(hashtext(pr.code || s.external_key)) % 420)
				else 520 + (abs(hashtext(pr.code || s.external_key)) % 460) end,
			${addDays(bgToday, -20)}::date, ${bgToday}::date
		from product pr
		join chain c on c.id = pr.chain_id and c.country_code = 'BG'
		join store s on s.chain_id = c.id and s.external_key like 'bulk-%'
		where pr.code like 'bulk-%'`);

	const gb = await count(sql`
		insert into price (product_id, store_id, source_id, kind, amount_minor,
			seen_from, last_seen_on)
		select pr.id, null, src.id,
			(case when abs(hashtext(pr.code)) % 5 = 0 then 'promo' else 'shelf' end)::price_kind,
			60 + (abs(hashtext(pr.code || c.slug)) % 700),
			${addDays(gbToday, -20)}::date, ${gbToday}::date
		from product pr
		join chain c on c.id = pr.chain_id and c.country_code = 'GB'
		join lateral (
			select id from source
			where source.chain_id = c.id and source.kind = 'online'
			order by slug limit 1
		) src on true
		where pr.code like 'bulk-%'`);
	await db.execute(sql`analyze`);
	return { bg, gb };
}
