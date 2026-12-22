/**
 * tesco-xapi: Tesco's Online prices from xapi.tesco.com, the GraphQL service
 * tesco.com itself calls (research R4). Type-driven: one `search` per active
 * UK Product type, first page only. The public `x-apikey` comes from Tesco's
 * own web bundles and reads need no account. Akamai blocks Bun's TLS
 * fingerprint, so the Source goes through the curl_cffi sidecar.
 *
 * Kinds: `price.actual` is the Shelf price; a promotion with a higher
 * `beforeDiscount` makes it a Promo price; "£3.75 Clubcard Price" is a Card
 * price (price.card-needs-card). Multi-buy offers ("Any 2 for £4.50") have
 * no single-item price and are left out.
 *
 * The photo (product.photo) is `defaultImageUrl`, the 225 px image
 * tesco.com shows in its own search results. Tesco's image CDN answers a
 * real Chrome with the photo and a headless browser with 403, so the e2e
 * browser sees placeholders (docs/research/2026-12-21-live-probes.md).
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

const XAPI = "https://xapi.tesco.com/";
const TIME_ZONE = "Europe/London";

const settings = z.object({
	apiKey: z.string().default("TvOSZJHlEk0pjniDGQFAc9Q59WGAR4dA"),
	count: z.number().int().min(1).max(48).default(24),
});

const FIELDS = `id tpnb tpnc gtin title brandName defaultImageUrl isForSale price { actual unitPrice unitOfMeasure } promotions { id promotionType startDate endDate description unitSellingInfo price { beforeDiscount afterDiscount } attributes }`;
const QUERY = `query Search($query: String!, $page: Int, $count: Int, $sortBy: String) { search(query: $query, page: $page, count: $count, sortBy: $sortBy) { info { total page count pageSize offset } results { node { ... on ProductType { ${FIELDS} } } } } }`;

const promotion = z.object({
	id: z.string().nullish(),
	startDate: z.string().nullish(),
	endDate: z.string().nullish(),
	description: z.string().nullish(),
	price: z
		.object({
			beforeDiscount: z.number().nullish(),
			afterDiscount: z.number().nullish(),
		})
		.nullish(),
	attributes: z.array(z.string()).nullish(),
});

const node = z.object({
	tpnc: z.string(),
	tpnb: z.string().nullish(),
	gtin: z.string().nullish(),
	title: z.string(),
	brandName: z.string().nullish(),
	/** A broken photo field drops the photo, never the prices. */
	defaultImageUrl: z.string().nullish().catch(null),
	price: z.object({
		actual: z.number(),
		unitPrice: z.number().nullish(),
		unitOfMeasure: z.string().nullish(),
	}),
	promotions: z.array(promotion).nullish(),
});

const answer = z
	.array(
		z.object({
			data: z
				.object({
					search: z
						.object({ results: z.array(z.object({ node: z.unknown() })) })
						.nullish(),
				})
				.nullish(),
			errors: z.array(z.object({ message: z.string() })).nullish(),
		}),
	)
	.min(1);

function readJson(res: HttpResponse): unknown {
	if (res.status !== 200)
		throw new Error(`xapi.tesco.com answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError("xapi.tesco.com answer is not JSON");
	}
}

function minor(pounds: number | null | undefined): number | null {
	return pounds !== null && pounds !== undefined && pounds > 0
		? Math.round(pounds * 100)
		: null;
}

/** The London date of an instant; an end at midnight is the day before. */
function londonDay(
	instant: string | null | undefined,
	end = false,
): string | undefined {
	if (!instant) return undefined;
	const at = new Date(instant);
	if (Number.isNaN(at.getTime())) return undefined;
	if (end && /T00:00:00(\.0+)?Z$/.test(instant)) at.setTime(at.getTime() - 1);
	return todayIn(TIME_ZONE, at);
}

const CLUBCARD = /^(?:£(\d+(?:\.\d{1,2})?)|(\d+)p) Clubcard Price$/i;

function clubcardPrice(description: string): number | null {
	const found = CLUBCARD.exec(description.trim());
	if (!found) return null;
	if (found[1]) return minor(Number(found[1]));
	return found[2] ? Number(found[2]) : null;
}

/** A 14-digit GTIN with a leading 0 is an EAN-13. */
function ean(gtin: string | null | undefined): string | undefined {
	if (!gtin) return undefined;
	return gtin.length === 14 && gtin.startsWith("0") ? gtin.slice(1) : gtin;
}

type Read =
	| { ok: true; observations: Observation[] }
	| { ok: false; reason: string };

export function readTescoNode(raw: unknown): Read {
	const parsed = node.safeParse(raw);
	if (!parsed.success)
		return { ok: false, reason: `node: ${parsed.error.issues[0]?.message}` };
	const n = parsed.data;
	const shelf = minor(n.price.actual);
	if (shelf === null) return { ok: false, reason: `no price for ${n.tpnc}` };
	const product: Observation["product"] = {
		code: n.tpnc,
		name: n.title,
		raw: {
			tpnb: n.tpnb ?? null,
			tpnc: n.tpnc,
			gtin: n.gtin ?? null,
			unitPrice: n.price.unitPrice ?? null,
			unitOfMeasure: n.price.unitOfMeasure ?? null,
		},
	};
	if (n.brandName) product.brand = n.brandName;
	// tesco.com gives a Product with no photo a stock "no image" picture.
	const photo = photoUrl(n.defaultImageUrl);
	if (photo && !photo.endsWith("/no-image.jpeg")) product.imageUrl = photo;
	const code = ean(n.gtin);
	if (code) product.ean = code;

	const observations: Observation[] = [];
	const add = (
		kind: Observation["kind"],
		amountMinor: number,
		p?: z.infer<typeof promotion>,
	) => {
		const o: Observation = { product, storeKey: null, kind, amountMinor };
		const from = londonDay(p?.startDate);
		const to = londonDay(p?.endDate, true);
		if (from) o.validFrom = from;
		if (to) o.validTo = to;
		observations.push(o);
	};

	let regular = shelf;
	let promo: z.infer<typeof promotion> | undefined;
	for (const p of n.promotions ?? []) {
		const isCard =
			(p.attributes ?? []).includes("CLUBCARD_PRICING") ||
			/clubcard price/i.test(p.description ?? "");
		if (isCard) {
			const card = clubcardPrice(p.description ?? "");
			if (card !== null && card < shelf) add("card", card, p);
			continue;
		}
		const before = minor(p.price?.beforeDiscount);
		if (before !== null && before > regular) {
			regular = before;
			promo = p;
		}
	}
	if (promo) {
		add("promo", shelf, promo);
		add("shelf", regular);
	} else add("shelf", shelf);
	return { ok: true, observations };
}

export const tescoXapi = defineAdapter({
	slug: "tesco-xapi",
	settings,
	transport: "impersonate",
	coverage: "partial",
	async *collect(ctx) {
		const seen = new Set<string>();
		for (const t of ctx.activeTypes) {
			const term = t.searchTermsEn[0];
			if (!term) continue;
			const res = await ctx.http.request({
				url: XAPI,
				method: "POST",
				headers: {
					"x-apikey": ctx.settings.apiKey,
					language: "en-GB",
					region: "UK",
					"content-type": "application/json",
					accept: "application/json",
					referer: "https://www.tesco.com/groceries/en-GB/",
					origin: "https://www.tesco.com",
				},
				body: JSON.stringify([
					{
						operationName: "Search",
						variables: {
							query: term,
							page: 1,
							count: ctx.settings.count,
							sortBy: "relevance",
						},
						query: QUERY,
					},
				]),
			});
			if (res.status === 404) {
				ctx.skip(`search "${term}" answered 404`);
				continue;
			}
			const [first] = answer.parse(readJson(res));
			const results = first?.data?.search?.results;
			if (!results)
				throw new ParseError(
					`xapi search failed: ${first?.errors?.map((e) => e.message).join("; ") ?? "no data"}`,
				);
			for (const { node: raw } of results) {
				const read = readTescoNode(raw);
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
		if (req.url !== XAPI || !req.body) return null;
		const [op] = JSON.parse(req.body) as { variables?: { query?: string } }[];
		const query = op?.variables?.query;
		if (!query) return null;
		return `search-${query.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
	},
});
