/**
 * Asda: the public Algolia index behind asda.com search (research R8,
 * docs/research/2026-12-21-uk-price-sources.md). Type-driven: one search per
 * active type's English search term, first page only. Prices are national
 * online prices for one price zone (`EN` is England, so London).
 *
 * A hit whose zone price has a higher `WASPRICE` is a Promo price at
 * `PRICE` plus a Shelf price at `WASPRICE`; otherwise `PRICE` is the Shelf
 * price.
 *
 * The photo (product.photo) is `IMAGE_ID` on Asda's Scene7 image server, the
 * address asda.com loads, asked 300 px wide.
 */
import { z } from "zod";

import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpRequest,
	type Observation,
} from "../types.server";

/** Asda's search-only key, published in the asda.com page config. */
const ASDA_SEARCH_KEY = "03e4272048dd17f771da37b57ff8a75e";

/** The attributes a hit carries; Product.raw keeps them all. */
const ATTRIBUTES = [
	"CIN",
	"NAME",
	"BRAND",
	"PACK_SIZE",
	"SALES_TYPE",
	"PRICES",
	"STATUS",
	"DISPLAY_ONLINE",
	"IMAGE_ID",
] as const;

const settings = z.object({
	appId: z.string().min(1),
	index: z.string().min(1),
	/** Price zone: EN England, NI Northern Ireland, SC Scotland, WA Wales. */
	zone: z.enum(["EN", "NI", "SC", "WA"]).default("EN"),
	apiKey: z.string().min(1).default(ASDA_SEARCH_KEY),
	hitsPerPage: z.number().int().min(1).max(1000).default(40),
});

type Settings = z.infer<typeof settings>;

const page = z.object({ hits: z.array(z.unknown()) });

const zonePrice = z.object({
	PRICE: z.number().positive(),
	WASPRICE: z.number().positive().optional(),
	OFFER: z.string().optional(),
});

const hit = z.object({
	CIN: z.string().min(1),
	NAME: z.string().min(1),
	BRAND: z.string().nullish(),
	PACK_SIZE: z.string().nullish(),
	DISPLAY_ONLINE: z.boolean().optional(),
	PRICES: z.record(z.string(), z.unknown()),
	/** A broken photo field drops the photo, never the prices. */
	IMAGE_ID: z.string().nullish().catch(null),
});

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
			origin: "https://www.asda.com",
			referer: "https://www.asda.com/",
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

/** "Cravendale" + "Arla Filtered ..." reads "Cravendale Arla Filtered ...". */
function displayName(name: string, brand: string | null | undefined): string {
	const clean = name.replace(/\s+/g, " ").trim();
	if (!brand?.trim()) return clean;
	return clean.toLowerCase().startsWith(brand.trim().toLowerCase())
		? clean
		: `${brand.trim()} ${clean}`;
}

/** The 300 px Scene7 photo for an `IMAGE_ID` (product.photo). */
function photoOf(imageId: string | null | undefined): string | undefined {
	const id = imageId?.trim();
	return id
		? `https://asdagroceries.scene7.com/is/image/asdagroceries/${encodeURIComponent(id)}?wid=300`
		: undefined;
}

function decode(body: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError("asda-algolia: answer is not JSON");
	}
}

export const asdaAlgolia = defineAdapter<Settings>({
	slug: "asda-algolia",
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
					if (h.DISPLAY_ONLINE === false || seen.has(h.CIN)) continue;
					const zone = zonePrice.safeParse(h.PRICES[ctx.settings.zone]);
					if (!zone.success) {
						ctx.skip(`${h.CIN}: no ${ctx.settings.zone} price`);
						continue;
					}
					seen.add(h.CIN);
					const photo = photoOf(h.IMAGE_ID);
					const productFields: Observation["product"] = {
						code: h.CIN,
						name: displayName(h.NAME, h.BRAND),
						...(h.BRAND?.trim() ? { brand: h.BRAND.trim() } : {}),
						...(h.PACK_SIZE?.trim() ? { sizeText: h.PACK_SIZE.trim() } : {}),
						...(photo ? { imageUrl: photo } : {}),
						raw,
					};
					const now = pence(zone.data.PRICE);
					const was =
						zone.data.WASPRICE === undefined ? null : pence(zone.data.WASPRICE);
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
		const term = new URL(req.url).searchParams.get("query");
		return term ? `search-${slugOf(term)}.json` : null;
	},
});
