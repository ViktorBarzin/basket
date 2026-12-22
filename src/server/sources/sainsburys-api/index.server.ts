/**
 * sainsburys-api: Sainsbury's Online prices from the groceries-api product
 * search its web app calls (research R4). Type-driven: one keyword search
 * per active UK Product type, first page only, through the curl_cffi
 * sidecar.
 *
 * The one live probe on 2026-12-21 got Akamai's 403 through the sidecar, so
 * the parser is built on a synthetic answer (fixtures/README.md) and a live
 * run is expected to end `blocked` until another route answers. Kinds:
 * `retail_price.price` is the Shelf price; a promotion with a higher
 * `original_price` makes it a Promo price; a Nectar Price is a Card price
 * (price.card-needs-card). Multi-buys are left out.
 *
 * The photo (product.photo) is the smallest of `assets.images[0].sizes` at
 * least 200 px wide (300x300 in public samples), else `assets.plp_image`,
 * else `image`, else `image_thumbnail`.
 */
import { z } from "zod";

import { todayIn } from "#/lib/dates";
import { photoUrl } from "#/lib/photo";
import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpResponse,
	type Observation,
} from "../types.server";

const SEARCH =
	"https://www.sainsburys.co.uk/groceries-api/gol-services/product/v1/product";

const settings = z.object({});

const promotion = z.object({
	strap_line: z.string().nullish(),
	original_price: z.number().nullish(),
	is_nectar: z.boolean().nullish(),
	start_date: z.string().nullish(),
	end_date: z.string().nullish(),
});

const PHOTO_MIN_WIDTH = 200;

/** A broken photo field drops the photo, never the prices. */
const photoText = z.string().nullish().catch(null);
const assets = z
	.object({
		plp_image: photoText,
		images: z
			.array(
				z.object({
					sizes: z
						.array(z.object({ width: z.number(), url: z.string() }))
						.nullish(),
				}),
			)
			.nullish(),
	})
	.nullish()
	.catch(null);

const product = z.object({
	product_uid: z.string(),
	name: z.string(),
	brand: z.string().nullish(),
	retail_price: z.object({ price: z.number() }),
	unit_price: z
		.object({ price: z.number().nullish(), measure: z.string().nullish() })
		.nullish(),
	nectar_price: z.object({ retail_price: z.number().nullish() }).nullish(),
	full_url: z.string().nullish(),
	image: photoText,
	image_thumbnail: photoText,
	assets,
	promotions: z.array(promotion).nullish(),
});

const answer = z.object({ products: z.array(z.unknown()) });

function photoOf(p: z.infer<typeof product>): string | null {
	const sized = (p.assets?.images?.[0]?.sizes ?? [])
		.filter((s) => s.width >= PHOTO_MIN_WIDTH)
		.sort((a, b) => a.width - b.width)
		.map((s) => photoUrl(s.url))
		.find((url) => url !== null);
	return (
		sized ??
		photoUrl(p.assets?.plp_image) ??
		photoUrl(p.image) ??
		photoUrl(p.image_thumbnail)
	);
}

function readJson(res: HttpResponse): unknown {
	if (res.status !== 200)
		throw new Error(`sainsburys.co.uk answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError("sainsburys.co.uk answer is not JSON");
	}
}

function minor(pounds: number | null | undefined): number | null {
	return pounds !== null && pounds !== undefined && pounds > 0
		? Math.round(pounds * 100)
		: null;
}

function londonDay(instant: string | null | undefined): string | undefined {
	if (!instant) return undefined;
	const at = new Date(instant);
	return Number.isNaN(at.getTime()) ? undefined : todayIn("Europe/London", at);
}

const NECTAR =
	/nectar price\s*£\s*(\d+(?:\.\d{1,2})?)|£\s*(\d+(?:\.\d{1,2})?)\s*nectar price/i;
const MULTI_BUY = /\b(any|buy)\s+\d+|\d+\s+for\b/i;

type Read =
	| { ok: true; observations: Observation[] }
	| { ok: false; reason: string };

export function readSainsburysProduct(raw: unknown): Read {
	const parsed = product.safeParse(raw);
	if (!parsed.success)
		return { ok: false, reason: `product: ${parsed.error.issues[0]?.message}` };
	const p = parsed.data;
	const shelf = minor(p.retail_price.price);
	if (shelf === null)
		return { ok: false, reason: `no price for ${p.product_uid}` };
	const out: Observation["product"] = {
		code: p.product_uid,
		name: p.name,
		raw: {
			productUid: p.product_uid,
			unitPrice: p.unit_price ?? null,
			url: p.full_url ?? null,
		},
	};
	if (p.brand) out.brand = p.brand;
	const photo = photoOf(p);
	if (photo) out.imageUrl = photo;
	const observations: Observation[] = [];
	const add = (
		kind: Observation["kind"],
		amountMinor: number,
		promo?: z.infer<typeof promotion>,
	) => {
		const o: Observation = { product: out, storeKey: null, kind, amountMinor };
		const from = londonDay(promo?.start_date);
		const to = londonDay(promo?.end_date);
		if (from) o.validFrom = from;
		if (to) o.validTo = to;
		observations.push(o);
	};
	let regular = shelf;
	let promoted: z.infer<typeof promotion> | undefined;
	for (const promo of p.promotions ?? []) {
		const strap = promo.strap_line ?? "";
		if (MULTI_BUY.test(strap)) continue;
		if (promo.is_nectar || /nectar/i.test(strap)) {
			const match = NECTAR.exec(strap);
			const card =
				minor(p.nectar_price?.retail_price) ??
				minor(Number(match?.[1] ?? match?.[2] ?? Number.NaN));
			if (card !== null && card < shelf) add("card", card, promo);
			continue;
		}
		const before = minor(promo.original_price);
		if (before !== null && before > regular) {
			regular = before;
			promoted = promo;
		}
	}
	if (promoted) {
		add("promo", shelf, promoted);
		add("shelf", regular);
	} else add("shelf", shelf);
	return { ok: true, observations };
}

export const sainsburysApi = defineAdapter({
	slug: "sainsburys-api",
	settings,
	transport: "impersonate",
	coverage: "partial",
	async *collect(ctx) {
		const seen = new Set<string>();
		for (const t of ctx.activeTypes) {
			const term = t.searchTermsEn[0];
			if (!term) continue;
			const res = await ctx.http.request({
				url: `${SEARCH}?filter[keyword]=${encodeURIComponent(term)}`,
				headers: {
					accept: "application/json",
					"accept-language": "en-GB,en;q=0.9",
					referer: `https://www.sainsburys.co.uk/gol-ui/SearchResults/${encodeURIComponent(term)}`,
				},
			});
			if (res.status === 404) {
				ctx.skip(`search "${term}" answered 404`);
				continue;
			}
			const page = answer.parse(readJson(res));
			for (const raw of page.products) {
				const read = readSainsburysProduct(raw);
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
		const url = new URL(req.url);
		if (url.origin + url.pathname !== SEARCH) return null;
		const term = url.searchParams.get("filter[keyword]");
		if (!term) return null;
		return `search-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
	},
});
