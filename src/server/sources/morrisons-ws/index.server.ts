/**
 * Morrisons: the webproductpagews v6 search API of its Ocado-platform shop
 * (research R8, docs/research/2026-12-21-uk-price-sources.md). Morrisons
 * picks the price region on its side and the answer names none. Type-driven:
 * one search per active type's English search term, first page only.
 *
 * Prices per Product:
 * - Shelf: `price.amount`.
 * - Card: a promotion naming the More Card (or of type `LOYALTY`), at the
 *   amount its description names, else at `promoPrice`.
 * - Promo: `promoPrice` backed by a single-item offer, or a multi-buy
 *   ("Buy 2 for £4") at its unit price, as the Bulgarian price file reports
 *   multi-buys. The cheapest one below the Shelf price counts.
 *
 * The photo (product.photo) is `image.src`, the 300 px JPEG the shop's own
 * product tiles use. Product.raw leaves the image fields out.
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

/** Product fields left out of Product.raw: image links, most of the answer. */
const IMAGE_FIELDS = new Set([
	"images",
	"image",
	"imagePaths",
	"imageConfig",
	"imageIds",
]);

const settings = z.object({
	pageSize: z.number().int().min(1).max(100).default(40),
});

type Settings = z.infer<typeof settings>;

const page = z.object({
	productGroups: z.array(
		z.object({ decoratedProducts: z.array(z.unknown()).default([]) }),
	),
});

const money = z.object({ amount: z.string().regex(/^\d+(\.\d{1,2})?$/) });

const promotion = z.object({
	description: z.string().nullish(),
	type: z.string().nullish(),
	requiredProductQuantity: z.number().int().nullish(),
});

type Promotion = z.infer<typeof promotion>;

const item = z.object({
	retailerProductId: z.string().min(1),
	name: z.string().min(1),
	brand: z.string().nullish(),
	packSizeDescription: z.string().nullish(),
	price: money,
	promoPrice: money.nullish(),
	promotions: z.array(promotion).nullish(),
	/** A broken photo field drops the photo, never the prices. */
	image: z.object({ src: z.string() }).nullish().catch(null),
});

type Item = z.infer<typeof item>;

function searchRequest(s: Settings, term: string): HttpRequest {
	const params = new URLSearchParams({
		q: term,
		tag: "web",
		maxPageSize: String(s.pageSize),
		maxProductsToDecorate: String(s.pageSize),
		includeAdditionalPageInfo: "true",
	});
	return {
		url: `https://groceries.morrisons.com/api/webproductpagews/v6/product-pages/search?${params}`,
		headers: { accept: "application/json", "user-agent": USER_AGENT },
	};
}

function slugOf(term: string): string {
	return term
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const pence = (m: { amount: string }) => Math.round(Number(m.amount) * 100);

/** "Buy 2 for £4" or "3 for 90p": the price of one item, in pence. */
function multiBuyUnit(text: string): number | null {
	const pounds = text.match(/(\d+)\s*for\s*£\s*(\d+(?:\.\d{1,2})?)/i);
	if (pounds?.[1] && pounds[2] && Number(pounds[1]) > 1)
		return Math.round((Number(pounds[2]) * 100) / Number(pounds[1]));
	const p = text.match(/(\d+)\s*for\s*(\d+)\s*p\b/i);
	if (p?.[1] && p[2] && Number(p[1]) > 1)
		return Math.round(Number(p[2]) / Number(p[1]));
	return null;
}

/** The one price a text names ("More Card Price £1.50"), in pence. */
function namedPrice(text: string): number | null {
	const multi = multiBuyUnit(text);
	if (multi !== null) return multi;
	const pounds = [...text.matchAll(/£\s*(\d+(?:\.\d{1,2})?)/g)];
	if (pounds.length === 1 && pounds[0]?.[1])
		return Math.round(Number(pounds[0][1]) * 100);
	const p = [...text.matchAll(/(\d+)\s*p\b/g)];
	if (pounds.length === 0 && p.length === 1 && p[0]?.[1])
		return Number(p[0][1]);
	return null;
}

const isCard = (p: Promotion) =>
	p.type?.toUpperCase() === "LOYALTY" ||
	/more\s*card/i.test(p.description ?? "");

const cheapestBelow = (amounts: (number | null)[], shelf: number) =>
	amounts.reduce<number | null>(
		(best, a) =>
			a !== null && a > 0 && a < shelf && (best === null || a < best)
				? a
				: best,
		null,
	);

/** The Card and Promo amounts of `it`, each null when there is none. */
function reductions(
	it: Item,
	shelf: number,
): { card: number | null; promo: number | null } {
	const promotions = it.promotions ?? [];
	const promoPrice = it.promoPrice ? pence(it.promoPrice) : null;
	const card = promotions.filter(isCard);
	const offers = promotions.filter((p) => !isCard(p));
	const single = offers.filter(
		(p) =>
			(p.requiredProductQuantity ?? 1) <= 1 &&
			multiBuyUnit(p.description ?? "") === null,
	);
	return {
		card: cheapestBelow(
			card.map((p) => namedPrice(p.description ?? "") ?? promoPrice),
			shelf,
		),
		promo: cheapestBelow(
			[
				// With a card promotion, promoPrice is the card's.
				card.length === 0 && single.length > 0 ? promoPrice : null,
				...offers.map((p) => multiBuyUnit(p.description ?? "")),
			],
			shelf,
		),
	};
}

function decode(body: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError("morrisons-ws: answer is not JSON");
	}
}

function withoutImages(raw: unknown): unknown {
	if (typeof raw !== "object" || raw === null) return raw;
	return Object.fromEntries(
		Object.entries(raw).filter(([k]) => !IMAGE_FIELDS.has(k)),
	);
}

export const morrisonsWs = defineAdapter<Settings>({
	slug: "morrisons-ws",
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
				const groups = page.parse(decode(res.body)).productGroups;
				for (const raw of groups.flatMap((g) => g.decoratedProducts)) {
					const parsed = item.safeParse(raw);
					if (!parsed.success) {
						ctx.skip(
							`product: ${parsed.error.issues[0]?.message ?? "unreadable"}`,
						);
						continue;
					}
					const it = parsed.data;
					if (seen.has(it.retailerProductId)) continue;
					seen.add(it.retailerProductId);
					const productFields: Observation["product"] = {
						code: it.retailerProductId,
						name: it.name.replace(/\s+/g, " ").trim(),
						...(it.brand?.trim() ? { brand: it.brand.trim() } : {}),
						...(it.packSizeDescription?.trim()
							? { sizeText: it.packSizeDescription.trim() }
							: {}),
						...(it.image?.src.trim() ? { imageUrl: it.image.src.trim() } : {}),
						raw: withoutImages(raw),
					};
					const shelf = pence(it.price);
					yield {
						product: productFields,
						storeKey: null,
						kind: "shelf",
						amountMinor: shelf,
					};
					const { card, promo } = reductions(it, shelf);
					if (promo !== null)
						yield {
							product: productFields,
							storeKey: null,
							kind: "promo",
							amountMinor: promo,
						};
					if (card !== null)
						yield {
							product: productFields,
							storeKey: null,
							kind: "card",
							amountMinor: card,
						};
				}
			}
		}
	},

	fixtureKey(req) {
		const term = new URL(req.url).searchParams.get("q");
		return term ? `search-${slugOf(term)}.json` : null;
	},
});
