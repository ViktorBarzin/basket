/**
 * The seed, run by the migrate entrypoint after the migrations
 * (src/entrypoints/migrate.ts) and by tests after migratedTestDatabase.
 * Idempotent: Countries, Chains, Product types and watched settlements are
 * inserted on conflict do nothing, so Shopper edits to seeded rows survive.
 * Source rows belong to the code (no Shopper edits them), so their
 * configuration follows seed-data.server.ts on every run, except `enabled`
 * and `egress`, which an operator may change by hand.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import kzpCategories from "../../../data/kzp-categories.json";
import ukStaples from "../../../data/uk-staples.json";
import type { Db, Tx } from "../db.server";
import {
	category,
	chain,
	country,
	OTHER_CATEGORY_ID,
	productType,
	source,
	watchedSettlement,
} from "./schema.server";
import {
	seedChains,
	seedCountries,
	seedSources,
	seedWatchedSettlements,
} from "./seed-data.server";

const seedType = z.object({
	slug: z.string().regex(/^[a-z0-9-]+$/),
	name_en: z.string().min(1),
	name_bg: z.string().min(1),
	unit: z.enum(["g", "ml", "piece"]),
	band_min: z.number().positive(),
	band_max: z.number().positive(),
	/** A Category slug (category.every-type-has-one); unknown slugs land in `other`. */
	category: z.string().min(1),
	kzp_category: z.number().int().min(1).max(101).optional(),
	uk_staple: z.boolean().optional(),
	search_terms_en: z.array(z.string()),
	search_terms_bg: z.array(z.string()),
});
export type SeedType = z.infer<typeof seedType>;

/** Both seed files, parsed. Throws on a malformed entry. */
export function seedTypes(): SeedType[] {
	return [
		...z.array(seedType).parse(kzpCategories),
		...z.array(seedType).parse(ukStaples),
	];
}

export async function seedDatabase(db: Db | Tx): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.insert(country)
			.values([...seedCountries])
			.onConflictDoNothing();

		await tx
			.insert(chain)
			.values(
				seedChains.map((c) => ({
					countryCode: c.country,
					slug: c.slug,
					name: c.name,
					loyaltyCardName: c.loyaltyCardName,
					kzpEik: c.kzpEik,
				})),
			)
			.onConflictDoNothing();

		const chains = await tx.select().from(chain);
		const chainId = (countryCode: string, slug: string | null) => {
			if (slug === null) return null;
			const row = chains.find(
				(c) => c.countryCode === countryCode && c.slug === slug,
			);
			if (!row) throw new Error(`seed: no Chain ${countryCode}/${slug}`);
			return row.id;
		};

		for (const s of seedSources) {
			const values = {
				countryCode: s.country,
				chainId: chainId(s.country, s.chain),
				kind: s.kind,
				coverage: s.coverage,
				transport: s.transport,
				freshnessDays: s.freshnessDays ?? 2,
				maxRequests: s.maxRequests ?? 400,
				requestDelayMs: s.requestDelayMs ?? 1000,
				schedule: s.schedule,
				retiredOn: s.retiredOn ?? null,
				settings: s.settings ?? {},
			};
			await tx
				.insert(source)
				.values({ slug: s.slug, ...values })
				.onConflictDoUpdate({ target: source.slug, set: values });
		}

		const categories = await tx
			.select({ id: category.id, slug: category.slug })
			.from(category);
		const categoryId = (slug: string) =>
			categories.find((c) => c.slug === slug)?.id ?? OTHER_CATEGORY_ID;

		await tx
			.insert(productType)
			.values(
				seedTypes().map((t) => ({
					categoryId: categoryId(t.category),
					slug: t.slug,
					nameEn: t.name_en,
					nameBg: t.name_bg,
					unit: t.unit,
					bandMin: t.band_min,
					bandMax: t.band_max,
					kzpCategory: t.kzp_category ?? null,
					searchTermsEn: t.search_terms_en,
					searchTermsBg: t.search_terms_bg,
					ukStaple: t.uk_staple ?? false,
					origin: "seed" as const,
				})),
			)
			.onConflictDoNothing();

		await tx
			.insert(watchedSettlement)
			.values(
				seedWatchedSettlements.map((settlementCode) => ({ settlementCode })),
			)
			.onConflictDoNothing();
	});
}

/** The id of a seeded Source, for tests and the CLI. */
export async function sourceIdBySlug(
	db: Db | Tx,
	slug: string,
): Promise<string> {
	const [row] = await db
		.select({ id: source.id })
		.from(source)
		.where(eq(source.slug, slug));
	if (!row) throw new Error(`no Source "${slug}"`);
	return row.id;
}

/** The id of a seeded Chain. */
export async function chainIdBySlug(
	db: Db | Tx,
	countryCode: string,
	slug: string,
): Promise<string> {
	const [row] = await db
		.select({ id: chain.id })
		.from(chain)
		.where(and(eq(chain.countryCode, countryCode), eq(chain.slug, slug)));
	if (!row) throw new Error(`no Chain ${countryCode}/${slug}`);
	return row.id;
}

/** Row counts of the seeded tables, for the idempotence check. */
export async function seedCounts(db: Db | Tx): Promise<Record<string, number>> {
	const [row] = await db.execute<Record<string, number>>(sql`
		select
			(select count(*)::int from country) as countries,
			(select count(*)::int from chain) as chains,
			(select count(*)::int from source) as sources,
			(select count(*)::int from product_type) as product_types,
			(select count(*)::int from watched_settlement) as watched_settlements`);
	return row ?? {};
}
