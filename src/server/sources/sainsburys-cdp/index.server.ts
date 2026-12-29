/**
 * sainsburys-cdp: Sainsbury's Online prices from its search page, loaded in
 * chrome-service (research R4). Akamai answers 403 to the groceries-api
 * product search, through the sidecar and from inside a browser page alike,
 * but serves the search page to a real browser. The page is rendered on the
 * server: its Next.js flight payload (`self.__next_f.push` script tags)
 * carries the first page of results as the groceries-api product records.
 *
 * Type-driven: one page load per active UK Product type, by its first English
 * term, each term once. Each load waits for the page's load event, and the
 * adapter reads the document as the server sent it, never the live DOM.
 *
 * Kinds: `retail_price.price` is the price the page shows first. A Nectar
 * promotion (`is_nectar`) with a higher `original_price` makes it a Card
 * price (price.card-needs-card) and `original_price` the Shelf price; any
 * other promotion with a higher `original_price` makes it a Promo price.
 * Multi-buys (`promo_group: multi_buy`) are left out: the shown price is the
 * price of one item.
 *
 * The photo (product.photo) is the smallest of `assets.images[0].sizes` at
 * least 200 px wide, else `assets.plp_image`, else `image`, else
 * `image_thumbnail`.
 */
import { z } from "zod";

import { todayIn } from "#/lib/dates";
import { photoUrl } from "#/lib/photo";
import { ParseError } from "#/server/collect/errors.server";
import { type ConnectPage, connectPage } from "../browser.server";
import {
	type ActiveType,
	defineAdapter,
	type Observation,
} from "../types.server";

const SEARCH = "https://www.sainsburys.co.uk/groceries/search";
/** Sainsbury's own hosts; Akamai's sensor script is served from the shop's. */
const ALLOW_HOSTS = /(^|\.)(sainsburys\.co\.uk|sainsburys-groceries\.co\.uk)$/;
const LOAD_TIMEOUT_MS = 45_000;

const settings = z.object({});

export function searchUrl(term: string): string {
	return `${SEARCH}?${new URLSearchParams({ searchTerm: term })}`;
}

/** One search per active type, by its first English term, each term once. */
function searchTerms(types: readonly ActiveType[]): string[] {
	const terms: string[] = [];
	for (const t of types) {
		const term = t.searchTermsEn[0]?.trim().toLowerCase();
		if (term && !terms.includes(term)) terms.push(term);
	}
	return terms;
}

const promotion = z.object({
	strap_line: z.string().nullish(),
	/** `simple` or `multi_buy`. */
	promo_group: z.string().nullish(),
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

const productSchema = z.object({
	product_uid: z.string(),
	name: z.string(),
	brand: z.string().nullish(),
	retail_price: z.object({ price: z.number() }),
	unit_price: z
		.object({ price: z.number().nullish(), measure: z.string().nullish() })
		.nullish(),
	full_url: z.string().nullish(),
	image: photoText,
	image_thumbnail: photoText,
	assets,
	promotions: z.array(promotion).nullish(),
});

type Product = z.infer<typeof productSchema>;
type Promotion = z.infer<typeof promotion>;

function photoOf(p: Product): string | null {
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

type Read =
	| { ok: true; observations: Observation[] }
	| { ok: false; reason: string };

export function readSainsburysProduct(raw: unknown): Read {
	const parsed = productSchema.safeParse(raw);
	if (!parsed.success)
		return { ok: false, reason: `product: ${parsed.error.issues[0]?.message}` };
	const p = parsed.data;
	const shown = minor(p.retail_price.price);
	if (shown === null)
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
	const priced = (
		kind: Observation["kind"],
		amountMinor: number,
		promo?: Promotion,
	): Observation => {
		const o: Observation = { product: out, storeKey: null, kind, amountMinor };
		const from = londonDay(promo?.start_date);
		const to = londonDay(promo?.end_date);
		if (from) o.validFrom = from;
		if (to) o.validTo = to;
		return o;
	};
	// The single-item promotion that cuts the most off: the shown price is
	// below its original_price. A multi-buy leaves the shown price as it is.
	let cut: { promo: Promotion; before: number } | null = null;
	for (const promo of p.promotions ?? []) {
		if (promo.promo_group === "multi_buy") continue;
		const before = minor(promo.original_price);
		if (before !== null && before > shown && before > (cut?.before ?? 0))
			cut = { promo, before };
	}
	if (cut === null) return { ok: true, observations: [priced("shelf", shown)] };
	const card =
		cut.promo.is_nectar || /nectar/i.test(cut.promo.strap_line ?? "");
	return {
		ok: true,
		observations: [
			priced(card ? "card" : "promo", shown, cut.promo),
			priced("shelf", cut.before),
		],
	};
}

/**
 * The Next.js flight payload of a server-rendered page: the string chunks of
 * its `self.__next_f.push([1, "..."])` script tags, in order.
 */
function flightOf(html: string): string | null {
	const chunks: string[] = [];
	for (const m of html.matchAll(
		/<script[^>]*>self\.__next_f\.push\((.*?)\)<\/script>/gs,
	)) {
		let entry: unknown;
		try {
			entry = JSON.parse(m[1] ?? "");
		} catch {
			throw new ParseError("a Next.js payload chunk is not JSON");
		}
		if (Array.isArray(entry) && entry[0] === 1 && typeof entry[1] === "string")
			chunks.push(entry[1]);
	}
	return chunks.length > 0 ? chunks.join("") : null;
}

/**
 * The JSON rows of a flight payload. A row is `<hex id>:<value>\n`; a text
 * row `<hex id>:T<hex byte length>,<text>` has no newline and may hold any
 * bytes, so it is skipped by its length.
 */
function* jsonRows(flight: string): Generator<unknown> {
	const bytes = new TextEncoder().encode(flight);
	const decoder = new TextDecoder();
	const NEWLINE = 0x0a;
	const COLON = 0x3a;
	const COMMA = 0x2c;
	let at = 0;
	while (at < bytes.length) {
		const colon = bytes.indexOf(COLON, at);
		if (colon < 0) return;
		const tag = bytes[colon + 1];
		if (tag === 0x54 /* T */) {
			const comma = bytes.indexOf(COMMA, colon);
			const length = Number.parseInt(
				decoder.decode(bytes.subarray(colon + 2, comma)),
				16,
			);
			if (comma < 0 || Number.isNaN(length))
				throw new ParseError("a Next.js payload text row has no length");
			at = comma + 1 + length;
			continue;
		}
		let end = bytes.indexOf(NEWLINE, colon);
		if (end < 0) end = bytes.length;
		const value = decoder.decode(bytes.subarray(colon + 1, end));
		at = end + 1;
		if (value.startsWith("{") || value.startsWith("["))
			try {
				yield JSON.parse(value);
			} catch {
				throw new ParseError("a Next.js payload row is not JSON");
			}
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every `products` array of product records under `value`. */
function* productLists(value: unknown): Generator<unknown[]> {
	if (Array.isArray(value)) {
		for (const item of value) yield* productLists(item);
		return;
	}
	if (!isRecord(value)) return;
	const list = value.products;
	if (
		Array.isArray(list) &&
		list.every((item) => isRecord(item) && "product_uid" in item)
	)
		yield list;
	for (const item of Object.values(value)) yield* productLists(item);
}

/** The product records of one search page, in page order. */
export function searchPageProducts(html: string): unknown[] {
	const flight = flightOf(html);
	if (flight === null)
		throw new ParseError("the search page has no Next.js payload");
	let found = false;
	const products: unknown[] = [];
	for (const row of jsonRows(flight))
		for (const list of productLists(row)) {
			found = true;
			products.push(...list);
		}
	if (!found)
		throw new ParseError("the search page's payload has no product list");
	return products;
}

export function createSainsburysCdp(connect: ConnectPage) {
	return defineAdapter({
		slug: "sainsburys-cdp",
		settings,
		transport: "browser",
		coverage: "partial",
		async *collect(ctx) {
			const seen = new Set<string>();
			for (const term of searchTerms(ctx.activeTypes)) {
				ctx.signal.throwIfAborted();
				const res = await ctx.http.request({ url: searchUrl(term) });
				if (res.status !== 200) {
					ctx.skip(`search "${term}" answered ${res.status}`);
					continue;
				}
				const page = new TextDecoder().decode(res.body);
				for (const raw of searchPageProducts(page)) {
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
			const term = url.searchParams.get("searchTerm");
			if (!term) return null;
			return `search-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`;
		},
		async openBrowser(cdpUrl, signal) {
			signal.throwIfAborted();
			const driver = await connect(cdpUrl, { allowHosts: ALLOW_HOSTS });
			return {
				request: (req) => driver.load(req.url, LOAD_TIMEOUT_MS),
				close: () => driver.close(),
			};
		},
	});
}

export const sainsburysCdp = createSainsburysCdp(connectPage);
