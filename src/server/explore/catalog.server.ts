/**
 * The catalog (GET /api/v1/catalog, MCP `get_catalog`): every key a View
 * filter takes, so a cold agent fills filters without guessing
 * (agent.self-describing).
 */
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
	type CountryCode,
	chainKey,
	FIELDS,
	PRICE_KINDS,
	SORT_KEYS_BY_SHOW,
	SOURCE_KINDS,
} from "#/lib/view";
import { listSourceStatuses } from "../collect/status.server";
import { category, chain, country, productType } from "../db/schema.server";
import type { Db } from "../db.server";

export const Catalog = z.object({
	countries: z.array(
		z.object({ code: z.string(), currency: z.string(), timeZone: z.string() }),
	),
	chains: z.array(
		z.object({
			key: z.string().describe("Chain key for View chains, such as gb-tesco."),
			country: z.string(),
			name: z.string(),
			cardName: z
				.string()
				.nullable()
				.describe("The Loyalty card that unlocks Card prices, or null."),
		}),
	),
	categories: z.array(
		z.object({
			slug: z.string(),
			nameEn: z.string(),
			nameBg: z.string(),
			typeCount: z.number().int(),
		}),
	),
	sources: z.array(
		z.object({
			slug: z.string(),
			country: z.string(),
			chain: z.string().nullable(),
			kind: z.string(),
			status: z.string(),
		}),
	),
	kinds: z.array(z.string()),
	sourceKinds: z.array(z.string()),
	fields: z.array(z.string()),
	sortKeys: z.record(z.string(), z.array(z.string())),
});
export type Catalog = z.infer<typeof Catalog>;

export async function getCatalog(
	db: Db,
	opts: { country?: CountryCode } = {},
): Promise<Catalog> {
	const where = opts.country ? eq(chain.countryCode, opts.country) : undefined;
	const countries = await db
		.select()
		.from(country)
		.where(opts.country ? eq(country.code, opts.country) : undefined)
		.orderBy(asc(country.code));
	const chains = await db
		.select()
		.from(chain)
		.where(where)
		.orderBy(asc(chain.countryCode), asc(chain.name));
	const categories = await db
		.select({
			slug: category.slug,
			nameEn: category.nameEn,
			nameBg: category.nameBg,
			typeCount: sql<number>`count(${productType.id})::int`,
		})
		.from(category)
		.leftJoin(productType, eq(productType.categoryId, category.id))
		.groupBy(category.id)
		.orderBy(asc(category.sortOrder));
	const sources = await listSourceStatuses(db, {
		...(opts.country ? { country: opts.country } : {}),
	});
	return {
		countries: countries.map((c) => ({
			code: c.code,
			currency: c.currency,
			timeZone: c.timeZone,
		})),
		chains: chains.map((c) => ({
			key: chainKey(c.countryCode, c.slug),
			country: c.countryCode,
			name: c.name,
			cardName: c.loyaltyCardName,
		})),
		categories: categories.map((c) => ({
			...c,
			typeCount: Number(c.typeCount),
		})),
		sources: sources.map((s) => ({
			slug: s.slug,
			country: s.country,
			chain: s.chain ? chainKey(s.country, s.chain) : null,
			kind: s.kind,
			status: s.status,
		})),
		kinds: [...PRICE_KINDS],
		sourceKinds: [...SOURCE_KINDS],
		fields: [...FIELDS],
		sortKeys: Object.fromEntries(
			Object.entries(SORT_KEYS_BY_SHOW).map(([k, v]) => [k, [...v]]),
		),
	};
}
