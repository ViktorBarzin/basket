/**
 * Iceland: the public Algolia index behind iceland.co.uk search (research
 * R8, docs/research/2026-12-21-uk-price-sources.md). The index refuses a
 * request without the storefront Referer. Type-driven: one search per active
 * type's English search term, first page only.
 *
 * The Shelf price is the headline `price.GBP`. `matrixPrices` (seven price
 * zones, none known to be London) stays in Product.raw. A multi-buy from
 * `productPromotions` ("3 for £6.00") becomes a Promo price at its unit
 * price, as the Bulgarian price file reports multi-buys; only promotions
 * open to every home-delivery customer count, not those for Rapid delivery
 * or for named customer groups.
 *
 * The photo (product.photo) is the `main` image group's `dis_base_link` on
 * Iceland's image server, asked 300 px wide. The index gives it as http;
 * the page loads only https, so the adapter asks the same host over https.
 */
import { z } from "zod";

import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpRequest,
	type Observation,
} from "../types.server";

/** Iceland's search-only key, published in the iceland.co.uk page. */
const ICELAND_SEARCH_KEY = "dd51afec328646fc6b538411032deeb0";

/** The attributes a hit carries; Product.raw keeps them all. */
const ATTRIBUTES = [
	"id",
	"name",
	"brand",
	"price",
	"priceInfo",
	"productPromotions",
	"matrixPrices",
	"in_stock",
	"bundle",
	"url",
	"image_groups",
] as const;

const settings = z.object({
	appId: z.string().min(1),
	index: z.string().min(1),
	apiKey: z.string().min(1).default(ICELAND_SEARCH_KEY),
	hitsPerPage: z.number().int().min(1).max(1000).default(40),
	/** The customer group whose promotions count. */
	customerGroup: z.string().min(1).default("NotRapidDelivery"),
});

type Settings = z.infer<typeof settings>;

const page = z.object({ hits: z.array(z.unknown()) });

const promotion = z.object({
	multibuyUnitPrice: z.string().regex(/^\d+(\.\d+)?$/),
	basedOnCustomerGroups: z.array(z.string()).optional(),
	startDate: z.string().optional(),
	endDate: z.string().optional(),
});

const hit = z.object({
	id: z.string().min(1),
	name: z.string().min(1),
	brand: z.string().nullish(),
	price: z.object({ GBP: z.number().positive() }).nullish(),
	in_stock: z.boolean().optional(),
	bundle: z.boolean().optional(),
	productPromotions: z
		.object({ nearPromos: z.array(z.unknown()).optional() })
		.nullish(),
	/** A broken photo field drops the photo, never the prices. */
	image_groups: z
		.array(
			z.object({
				view_type: z.string().nullish(),
				images: z.array(z.object({ dis_base_link: z.string() })).nullish(),
			}),
		)
		.nullish()
		.catch(null),
});

type Hit = z.infer<typeof hit>;

function searchRequest(s: Settings, term: string): HttpRequest {
	const params = new URLSearchParams({
		query: term,
		hitsPerPage: String(s.hitsPerPage),
		attributesToRetrieve: JSON.stringify(ATTRIBUTES),
		attributesToHighlight: "[]",
	});
	return {
		url: `https://${s.appId.toLowerCase()}-dsn.algolia.net/1/indexes/${encodeURIComponent(s.index)}?${params}`,
		headers: {
			accept: "application/json",
			"x-algolia-application-id": s.appId,
			"x-algolia-api-key": s.apiKey,
			origin: "https://www.iceland.co.uk",
			referer: "https://www.iceland.co.uk/",
		},
	};
}

function slugOf(term: string): string {
	return term
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const pence = (pounds: number) => Math.round(pounds * 100);

/** The 300 px https photo of the `main` image group (product.photo). */
function photoOf(h: Hit): string | undefined {
	const groups = h.image_groups ?? [];
	const group = groups.find((g) => g.view_type === "main") ?? groups[0];
	const link = group?.images?.[0]?.dis_base_link.trim();
	if (!link) return undefined;
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return undefined;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	url.protocol = "https:";
	if (url.search === "") url.search = "?w=300";
	return url.href;
}

function decode(body: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError("iceland-algolia: answer is not JSON");
	}
}

/** The cheapest promotion open to `group` on `forDate`, below `shelf`. */
function bestPromo(
	h: Hit,
	group: string,
	forDate: string,
	shelf: number,
): { amountMinor: number; validFrom?: string; validTo?: string } | null {
	let best: {
		amountMinor: number;
		validFrom?: string;
		validTo?: string;
	} | null = null;
	for (const raw of h.productPromotions?.nearPromos ?? []) {
		const p = promotion.safeParse(raw);
		if (!p.success) continue;
		const groups = p.data.basedOnCustomerGroups ?? [];
		if (groups.length > 0 && !groups.includes(group)) continue;
		const validFrom = p.data.startDate?.slice(0, 10);
		const validTo = p.data.endDate?.slice(0, 10);
		if (validFrom !== undefined && validFrom > forDate) continue;
		if (validTo !== undefined && validTo < forDate) continue;
		const amountMinor = pence(Number(p.data.multibuyUnitPrice));
		if (amountMinor <= 0 || amountMinor >= shelf) continue;
		if (best === null || amountMinor < best.amountMinor)
			best = {
				amountMinor,
				...(validFrom !== undefined ? { validFrom } : {}),
				...(validTo !== undefined ? { validTo } : {}),
			};
	}
	return best;
}

export const icelandAlgolia = defineAdapter<Settings>({
	slug: "iceland-algolia",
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
				for (const raw of page.parse(decode(res.body)).hits) {
					const item = hit.safeParse(raw);
					if (!item.success) {
						ctx.skip(`hit: ${item.error.issues[0]?.message ?? "unreadable"}`);
						continue;
					}
					const h = item.data;
					// A bundle is several Products sold together; each is listed too.
					if (h.bundle === true || seen.has(h.id)) continue;
					if (!h.price) {
						// Out of stock items have no price; an in-stock one should.
						if (h.in_stock !== false) ctx.skip(`${h.id}: no price`);
						continue;
					}
					seen.add(h.id);
					const photo = photoOf(h);
					const productFields: Observation["product"] = {
						code: h.id,
						name: h.name.replace(/\s+/g, " ").trim(),
						...(h.brand?.trim() ? { brand: h.brand.trim() } : {}),
						...(photo ? { imageUrl: photo } : {}),
						raw,
					};
					const shelf = pence(h.price.GBP);
					yield {
						product: productFields,
						storeKey: null,
						kind: "shelf",
						amountMinor: shelf,
					};
					const promo = bestPromo(
						h,
						ctx.settings.customerGroup,
						ctx.forDate,
						shelf,
					);
					if (promo)
						yield {
							product: productFields,
							storeKey: null,
							kind: "promo",
							...promo,
						};
				}
			}
		}
	},

	fixtureKey(req) {
		const term = new URL(req.url).searchParams.get("query");
		return term ? `search-${slugOf(term)}.json` : null;
	},
});
