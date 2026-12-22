/**
 * The catalog (GET /api/v1/catalog, MCP `get_catalog`): every key a View
 * filter takes, so a cold agent fills filters without guessing
 * (agent.self-describing).
 */
import { asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import { suggestKey } from "#/lib/suggest-key";
import {
	type CountryCode,
	chainKey,
	FIELDS,
	PRICE_KINDS,
	SORT_KEYS_BY_SHOW,
	SOURCE_KINDS,
	type View,
} from "#/lib/view";
import { listSourceStatuses } from "../collect/status.server";
import {
	category,
	chain,
	country,
	productType,
	source,
	store,
} from "../db/schema.server";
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

/** A filter value that names nothing in the database. */
export interface UnknownKey {
	key: "chains" | "stores" | "categories" | "types" | "sources";
	value: string;
}

/**
 * The View's filter values that name no Chain, Store, Category, Product type
 * or Source, in filter order, so an agent's typo is an error and never reads
 * as "no Prices" (agent.self-describing).
 */
export async function unknownViewKeys(
	db: Db,
	view: View,
): Promise<UnknownKey[]> {
	const missing = (
		key: UnknownKey["key"],
		asked: readonly string[] | undefined,
		found: readonly string[],
	): UnknownKey[] =>
		(asked ?? [])
			.filter((value) => !found.includes(value))
			.map((value) => ({ key, value }));
	const chains = view.chains?.length
		? (
				await db
					.select({ code: chain.countryCode, slug: chain.slug })
					.from(chain)
					.where(
						inArray(
							chain.slug,
							view.chains.map((k) => k.slice(k.indexOf("-") + 1)),
						),
					)
			).map((c) => chainKey(c.code, c.slug))
		: [];
	const stores = view.stores?.length
		? (
				await db
					.select({ id: store.id })
					.from(store)
					.where(inArray(store.id, view.stores))
			).map((r) => r.id)
		: [];
	const categories = view.categories?.length
		? (
				await db
					.select({ slug: category.slug })
					.from(category)
					.where(inArray(category.slug, view.categories))
			).map((r) => r.slug)
		: [];
	const types = view.types?.length
		? (
				await db
					.select({ slug: productType.slug })
					.from(productType)
					.where(inArray(productType.slug, view.types))
			).map((r) => r.slug)
		: [];
	const sources = view.sources?.length
		? (
				await db
					.select({ slug: source.slug })
					.from(source)
					.where(inArray(source.slug, view.sources))
			).map((r) => r.slug)
		: [];
	return [
		...missing("chains", view.chains, chains),
		...missing("stores", view.stores, stores),
		...missing("categories", view.categories, categories),
		...missing("types", view.types, types),
		...missing("sources", view.sources, sources),
	];
}

/** An unknown filter value and the real key it most likely meant. */
export interface CheckedKey extends UnknownKey {
	suggestion: string | null;
}

/**
 * The View's unknown filter values, each with a suggestion, for the
 * `/explore` page: a link with a typo names the typo and never reads as
 * "no Prices" (explore.view-in-link). Store ids get no suggestion.
 */
export async function checkViewKeys(db: Db, view: View): Promise<CheckedKey[]> {
	const unknown = await unknownViewKeys(db, view);
	if (unknown.length === 0) return [];
	const asked = new Set(unknown.map((u) => u.key));
	const keys: Record<UnknownKey["key"], string[]> = {
		chains: asked.has("chains")
			? (
					await db
						.select({ code: chain.countryCode, slug: chain.slug })
						.from(chain)
				).map((c) => chainKey(c.code, c.slug))
			: [],
		stores: [],
		categories: asked.has("categories")
			? (await db.select({ slug: category.slug }).from(category)).map(
					(r) => r.slug,
				)
			: [],
		types: asked.has("types")
			? (await db.select({ slug: productType.slug }).from(productType)).map(
					(r) => r.slug,
				)
			: [],
		sources: asked.has("sources")
			? (await db.select({ slug: source.slug }).from(source)).map((r) => r.slug)
			: [],
	};
	return unknown.map((u) => ({
		...u,
		suggestion: suggestKey(u.value, keys[u.key]),
	}));
}
