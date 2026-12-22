/**
 * Aldi UK: the commerce API behind aldi.co.uk search (research R8,
 * docs/research/2026-12-21-uk-price-sources.md). Aldi UK has no delivery, so
 * the `walk-in` prices for one service point are the national shop prices;
 * every item reads `notForSale`. Type-driven: one search per active type's
 * English search term, first page only.
 *
 * `price.amount` is in pence and is the Shelf price; when `wasPriceDisplay`
 * names a higher price, that is the Shelf price and `amount` the Promo price.
 *
 * The photo (product.photo) is the front asset (`FR01`, else the first),
 * whose address template takes a width and the item's URL slug, asked
 * 300 px wide.
 */
import { z } from "zod";

import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpRequest,
	type Observation,
} from "../types.server";

const USER_AGENT =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const PAGE_SIZES: readonly number[] = [12, 16, 24, 30, 32, 48, 60];

const settings = z.object({
	servicePoint: z.string().min(1),
	/** The API accepts only these page sizes. */
	limit: z
		.number()
		.int()
		.refine((n) => PAGE_SIZES.includes(n), "not a page size the API accepts")
		.default(60),
});

type Settings = z.infer<typeof settings>;

const page = z.object({ data: z.array(z.unknown()) });

const item = z.object({
	sku: z.string().min(1),
	name: z.string().min(1),
	brandName: z.string().nullish(),
	sellingSize: z.string().nullish(),
	discontinued: z.boolean().optional(),
	/** A broken photo field drops the photo, never the prices. */
	urlSlugText: z.string().nullish().catch(null),
	assets: z
		.array(z.object({ url: z.string(), assetType: z.string().nullish() }))
		.nullish()
		.catch(null),
	price: z.object({
		amount: z.number().int().positive(),
		wasPriceDisplay: z.string().nullish(),
	}),
});

function searchRequest(s: Settings, term: string): HttpRequest {
	const params = new URLSearchParams({
		currency: "GBP",
		serviceType: "walk-in",
		q: term,
		limit: String(s.limit),
		offset: "0",
		servicePoint: s.servicePoint,
	});
	return {
		url: `https://asl.api.aldi.co.uk/commerce/v3/product-search?${params}`,
		headers: {
			accept: "application/json",
			origin: "https://www.aldi.co.uk",
			referer: "https://www.aldi.co.uk/",
			"user-agent": USER_AGENT,
		},
	};
}

function slugOf(term: string): string {
	return term
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/** "£1.19" or "95p" in pence, or null. */
function displayPence(text: string | null | undefined): number | null {
	const pounds = text?.match(/£\s*(\d+(?:\.\d{1,2})?)/);
	if (pounds?.[1]) return Math.round(Number(pounds[1]) * 100);
	const p = text?.match(/(\d+)\s*p\b/);
	return p?.[1] ? Number(p[1]) : null;
}

type Item = z.infer<typeof item>;

/** The front photo, 300 px wide (product.photo). */
function photoOf(it: Item): string | undefined {
	const assets = it.assets ?? [];
	const front = assets.find((a) => a.assetType === "FR01") ?? assets[0];
	if (!front) return undefined;
	const slug = it.urlSlugText?.trim();
	const url = front.url
		.trim()
		.replaceAll("{width}", "300")
		.replaceAll(
			slug ? "{slug}" : "/{slug}",
			slug ? encodeURIComponent(slug) : "",
		);
	return url || undefined;
}

function decode(body: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError("aldi-search: answer is not JSON");
	}
}

export const aldiSearch = defineAdapter<Settings>({
	slug: "aldi-search",
	settings,
	transport: "direct",
	coverage: "partial",

	async *collect(ctx) {
		const seen = new Set<string>();
		for (const type of ctx.activeTypes) {
			for (const term of type.searchTermsEn) {
				ctx.signal.throwIfAborted();
				const res = await ctx.http.request(searchRequest(ctx.settings, term));
				if (res.status !== 200) {
					ctx.skip(`search "${term}" answered ${res.status}`);
					continue;
				}
				for (const raw of page.parse(decode(res.body)).data) {
					const parsed = item.safeParse(raw);
					if (!parsed.success) {
						ctx.skip(
							`item: ${parsed.error.issues[0]?.message ?? "unreadable"}`,
						);
						continue;
					}
					const it = parsed.data;
					if (it.discontinued === true || seen.has(it.sku)) continue;
					seen.add(it.sku);
					const photo = photoOf(it);
					const brand = it.brandName?.trim();
					const name = it.name.replace(/\s+/g, " ").trim();
					const productFields: Observation["product"] = {
						code: it.sku,
						name:
							brand && !name.toLowerCase().startsWith(brand.toLowerCase())
								? `${brand} ${name}`
								: name,
						...(brand ? { brand } : {}),
						...(it.sellingSize?.trim()
							? { sizeText: it.sellingSize.trim() }
							: {}),
						...(photo ? { imageUrl: photo } : {}),
						raw,
					};
					const now = it.price.amount;
					const was = displayPence(it.price.wasPriceDisplay);
					if (was !== null && was > now) {
						yield {
							product: productFields,
							storeKey: null,
							kind: "shelf",
							amountMinor: was,
						};
						yield {
							product: productFields,
							storeKey: null,
							kind: "promo",
							amountMinor: now,
						};
					} else {
						yield {
							product: productFields,
							storeKey: null,
							kind: "shelf",
							amountMinor: now,
						};
					}
				}
			}
		}
	},

	fixtureKey(req) {
		const term = new URL(req.url).searchParams.get("q");
		return term ? `search-${slugOf(term)}.json` : null;
	},
});
