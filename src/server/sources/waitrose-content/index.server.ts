/**
 * waitrose-content: Waitrose's Online prices from the content API its web
 * app calls, as an anonymous visitor (`Authorization: Bearer
 * unauthenticated`, research R4). Type-driven: one search per active UK
 * Product type, first 48 results. Waitrose closes the connection on plain
 * clients, so the Source goes through the curl_cffi sidecar.
 *
 * Kinds: `currentSaleUnitPrice` is the Shelf price; a promotion with a lower
 * `promotionUnitPrice` is a Promo price until `promotionExpiryDate`. A
 * myWaitrose-only offer needs the card, and Waitrose has no Loyalty card in
 * Basket, so it is left out; meal deals and multi-buys have no single-item
 * price and are left out too.
 *
 * The photo (product.photo) is the `medium` one of `productImageUrls`, the
 * sizes Waitrose's own pages pick from; a missing size falls back to the
 * next one.
 */
import { z } from "zod";

import { photoUrl } from "#/lib/photo";
import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpResponse,
	type Observation,
} from "../types.server";

const SEARCH =
	"https://www.waitrose.com/api/content-prod/v2/cms/publish/productcontent/search/-1?clientType=WEB_APP";

const settings = z.object({
	size: z.number().int().min(1).max(128).default(48),
});

const amount = z.object({ amount: z.number() });

const PHOTO_SIZES = ["medium", "large", "small", "extraLarge"] as const;

/** A broken photo field drops the photo, never the prices. */
const productImageUrls = z
	.object({
		small: z.string().nullish(),
		medium: z.string().nullish(),
		large: z.string().nullish(),
		extraLarge: z.string().nullish(),
	})
	.nullish()
	.catch(null);

const product = z.object({
	lineNumber: z.string(),
	name: z.string(),
	size: z.string().nullish(),
	brand: z.string().nullish(),
	id: z.string().nullish(),
	displayPriceQualifier: z.string().nullish(),
	productImageUrls,
	currentSaleUnitPrice: z.object({
		quantity: z.object({ uom: z.string().nullish() }).nullish(),
		price: amount,
	}),
	promotions: z
		.array(
			z.object({
				promotionUnitPrice: amount.nullish(),
				promotionDescription: z.string().nullish(),
				promotionExpiryDate: z.string().nullish(),
				myWaitrosePromotion: z.boolean().nullish(),
			}),
		)
		.nullish(),
});

const answer = z.object({
	totalMatches: z.number().nullish(),
	componentsAndProducts: z.array(
		z.object({ searchProduct: z.unknown().optional() }),
	),
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readJson(res: HttpResponse): unknown {
	if (res.status !== 200)
		throw new Error(`waitrose.com answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError("waitrose.com answer is not JSON");
	}
}

function minor(pounds: number): number | null {
	return pounds > 0 ? Math.round(pounds * 100) : null;
}

type Read =
	| { ok: true; observations: Observation[] }
	| { ok: false; reason: string };

export function readWaitroseProduct(raw: unknown): Read {
	const parsed = product.safeParse(raw);
	if (!parsed.success)
		return { ok: false, reason: `product: ${parsed.error.issues[0]?.message}` };
	const p = parsed.data;
	const shelf = minor(p.currentSaleUnitPrice.price.amount);
	if (shelf === null)
		return { ok: false, reason: `no price for ${p.lineNumber}` };
	const perKg = p.currentSaleUnitPrice.quantity?.uom === "KGM";
	const out: Observation["product"] = {
		code: p.lineNumber,
		name: p.name,
		raw: {
			id: p.id ?? null,
			lineNumber: p.lineNumber,
			unitPriceText: p.displayPriceQualifier ?? null,
			uom: p.currentSaleUnitPrice.quantity?.uom ?? null,
		},
	};
	// A product sold by weight is priced per kg.
	const sizeText = perKg ? "1kg" : p.size;
	if (sizeText) out.sizeText = sizeText;
	if (p.brand) out.brand = p.brand;
	const images = p.productImageUrls;
	const photo = PHOTO_SIZES.map((size) => photoUrl(images?.[size])).find(
		(url) => url !== null,
	);
	if (photo) out.imageUrl = photo;

	let promo: { amount: number; validTo?: string } | null = null;
	for (const offer of p.promotions ?? []) {
		if (offer.myWaitrosePromotion) continue;
		const price = offer.promotionUnitPrice
			? minor(offer.promotionUnitPrice.amount)
			: null;
		if (price === null || price >= shelf) continue;
		if (promo === null || price < promo.amount) {
			promo = { amount: price };
			const to = offer.promotionExpiryDate;
			if (to && ISO_DATE.test(to)) promo.validTo = to;
		}
	}
	const observations: Observation[] = [
		{ product: out, storeKey: null, kind: "shelf", amountMinor: shelf },
	];
	if (promo) {
		const o: Observation = {
			product: out,
			storeKey: null,
			kind: "promo",
			amountMinor: promo.amount,
		};
		if (promo.validTo) o.validTo = promo.validTo;
		observations.push(o);
	}
	return { ok: true, observations };
}

export const waitroseContent = defineAdapter({
	slug: "waitrose-content",
	settings,
	transport: "impersonate",
	coverage: "partial",
	async *collect(ctx) {
		const seen = new Set<string>();
		for (const t of ctx.activeTypes) {
			const term = t.searchTermsEn[0];
			if (!term) continue;
			const res = await ctx.http.request({
				url: SEARCH,
				method: "POST",
				headers: {
					authorization: "Bearer unauthenticated",
					"content-type": "application/json",
					accept: "application/json",
					"accept-language": "en-GB,en;q=0.9",
					origin: "https://www.waitrose.com",
					referer: `https://www.waitrose.com/ecom/shop/search?&searchTerm=${encodeURIComponent(term)}`,
				},
				body: JSON.stringify({
					customerSearchRequest: {
						queryParams: {
							searchTerm: term,
							start: 0,
							size: ctx.settings.size,
							sortBy: "RELEVANCE",
						},
					},
				}),
			});
			if (res.status === 404) {
				ctx.skip(`search "${term}" answered 404`);
				continue;
			}
			const page = answer.parse(readJson(res));
			for (const { searchProduct } of page.componentsAndProducts) {
				if (searchProduct === undefined) continue;
				const read = readWaitroseProduct(searchProduct);
				if (!read.ok) {
					ctx.skip(read.reason);
					continue;
				}
				const code = read.observations[0]?.product.code ?? "";
				if (seen.has(code)) continue;
				seen.add(code);
				yield* read.observations;
			}
		}
	},
	fixtureKey(req) {
		if (req.url !== SEARCH || !req.body) return null;
		const body = JSON.parse(req.body) as {
			customerSearchRequest?: { queryParams?: { searchTerm?: string } };
		};
		const term = body.customerSearchRequest?.queryParams?.searchTerm;
		if (!term) return null;
		return `search-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
	},
});
