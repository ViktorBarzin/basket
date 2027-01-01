/**
 * Ocado over chrome-service (research R4). AWS WAF answers a cold request
 * with an empty 202, so a run opens one fresh context on chrome-service,
 * loads ocado.com once to let the WAF script set its `aws-waf-token`
 * cookie, then calls Ocado's own search API from inside that page, one
 * search per active UK Product type. Prices are national Online prices for
 * the whole Chain: the Shelf price and, where the item is cut, the Promo
 * price. Multi-buy offers ("Buy any 2 for £4.50") are kept in the raw record
 * only, since they are not a price for one item.
 *
 * The warm-up page load is the only request outside the run's SourceHttp
 * count; a 401, 403 or 429 on it still stops the run as `blocked`.
 */
import { z } from "zod";

import {
	ParseError,
	RequestFailed,
	SourceBlocked,
} from "../../collect/errors.server";
import { BLOCKING_STATUSES } from "../../collect/http.server";
import {
	type ConnectPage,
	connectPage,
	type PageDriver,
} from "../browser.server";
import {
	type ActiveType,
	type BrowserSession,
	defineAdapter,
	type Observation,
} from "../types.server";

export const WARM_URL = "https://www.ocado.com/";
const SEARCH_URL =
	"https://www.ocado.com/api/webproductpagews/v6/product-pages/search";
const SEARCH_PATH = new URL(SEARCH_URL).pathname;
/** Ocado's own hosts and the AWS WAF challenge script's. */
const ALLOW_HOSTS =
	/(^|\.)(ocado\.com|ocadocdn\.com|awswaf\.com|amazonaws\.com)$/;
const WAF_COOKIE = "aws-waf-token";
const CSRF = /"csrf":\{"token":"([^"]+)"/;

export interface SessionTimings {
	/** How long the WAF challenge may take to set its cookie. */
	clearTimeoutMs: number;
	/** How long to look for the CSRF token once the cookie is set. */
	csrfGraceMs: number;
	pollMs: number;
}

const TIMINGS: SessionTimings = {
	clearTimeoutMs: 30_000,
	csrfGraceMs: 5_000,
	pollMs: 250,
};
const GOTO_TIMEOUT_MS = 45_000;

const settingsSchema = z.object({
	/** Products asked for per search; the run keeps the first page. */
	pageSize: z.number().int().min(1).max(100).default(50),
});

export type OcadoSettings = z.infer<typeof settingsSchema>;

export function searchUrl(term: string, pageSize: number): string {
	const qs = new URLSearchParams({
		q: term,
		tag: "web",
		maxPageSize: String(pageSize),
		maxProductsToDecorate: String(pageSize),
	});
	return `${SEARCH_URL}?${qs}`;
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

const money = z.object({ amount: z.string(), currency: z.string() });

const searchPage = z.object({
	productGroups: z.array(
		z.object({
			decoratedProducts: z.array(z.unknown()).optional(),
		}),
	),
});

const productSchema = z.object({
	productId: z.string(),
	retailerProductId: z.string().min(1),
	name: z.string().min(1),
	brand: z.string().nullish(),
	packSizeDescription: z.string().nullish(),
	price: money,
	promoPrice: money.nullish(),
	unitPrice: z.object({ price: money, unit: z.string().nullish() }).nullish(),
	available: z.boolean().nullish(),
	promotions: z
		.array(z.object({ description: z.string().nullish() }))
		.nullish(),
	categoryPath: z.array(z.string()).nullish(),
	/** product.photo; an image Basket cannot read only loses the photo. */
	image: z.object({ src: z.string() }).nullish().catch(null),
});

type OcadoProduct = z.infer<typeof productSchema>;

/** "3.15" GBP as 315 pence, or null. */
function pence(m: z.infer<typeof money>): number | null {
	const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(m.amount.trim());
	if (m.currency !== "GBP" || !match) return null;
	const pounds = Number(match[1]);
	const fraction = Number((match[2] ?? "0").padEnd(2, "0"));
	return pounds * 100 + fraction;
}

/**
 * product.photo: the entry's `image.src`, the 300x300 photo the search page
 * shows, on Ocado's own `/images-v3/` path. A relative path is read against
 * ocado.com.
 */
function photoOf(image: OcadoProduct["image"]): string | undefined {
	const src = image?.src.trim();
	if (!src) return undefined;
	try {
		return new URL(src, WARM_URL).href;
	} catch {
		return undefined;
	}
}

function observationsOf(p: OcadoProduct): Observation[] | null {
	const shelf = pence(p.price);
	if (shelf === null || shelf <= 0) return null;
	const promo = p.promoPrice ? pence(p.promoPrice) : null;
	const imageUrl = photoOf(p.image);
	const product: Observation["product"] = {
		code: p.retailerProductId,
		name: p.name,
		...(p.brand ? { brand: p.brand } : {}),
		...(p.packSizeDescription ? { sizeText: p.packSizeDescription } : {}),
		...(imageUrl ? { imageUrl } : {}),
		raw: {
			productId: p.productId,
			retailerProductId: p.retailerProductId,
			price: p.price,
			promoPrice: p.promoPrice ?? null,
			unitPrice: p.unitPrice ?? null,
			available: p.available ?? null,
			offers: (p.promotions ?? []).flatMap((o) =>
				o.description ? [o.description] : [],
			),
			categoryPath: p.categoryPath ?? [],
		},
	};
	const out: Observation[] = [
		{ product, storeKey: null, kind: "shelf", amountMinor: shelf },
	];
	if (promo !== null && promo > 0 && promo < shelf)
		out.push({ product, storeKey: null, kind: "promo", amountMinor: promo });
	return out;
}

function fixtureName(term: string): string {
	const slug = term
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return `search-${slug}.json`;
}

/**
 * Clears the WAF challenge on a fresh page and returns a session whose
 * requests run inside it. Closes the page on any failure, so a run that
 * stops here leaves nothing open on chrome-service.
 */
export async function openOcadoSession(
	driver: PageDriver,
	timings: SessionTimings = TIMINGS,
	warmUrl: string = WARM_URL,
): Promise<BrowserSession> {
	let csrf: string | null = null;
	try {
		const first = await driver.goto(warmUrl, GOTO_TIMEOUT_MS);
		if (first !== null && BLOCKING_STATUSES.has(first))
			throw new SourceBlocked(first, warmUrl);
		const deadline = Date.now() + timings.clearTimeoutMs;
		let clearedAt: number | null = null;
		for (;;) {
			if (
				clearedAt === null &&
				(await driver.cookieNames()).includes(WAF_COOKIE)
			)
				clearedAt = Date.now();
			const status = driver.documentStatus();
			if (status !== null && BLOCKING_STATUSES.has(status))
				throw new SourceBlocked(status, warmUrl);
			if (clearedAt !== null) {
				const html = await driver.html();
				if (html !== null) csrf = CSRF.exec(html)?.[1] ?? null;
				if (csrf !== null || Date.now() >= clearedAt + timings.csrfGraceMs)
					break;
			} else if (Date.now() >= deadline) {
				throw new RequestFailed(
					"timeout",
					`the AWS WAF challenge on ${warmUrl} did not clear in ${timings.clearTimeoutMs} ms`,
				);
			}
			await driver.wait(timings.pollMs);
		}
	} catch (err) {
		await driver.close().catch(() => undefined);
		throw err;
	}
	return {
		request: (req) =>
			driver.fetch(
				csrf === null || req.headers?.["x-csrf-token"] !== undefined
					? req
					: { ...req, headers: { ...req.headers, "x-csrf-token": csrf } },
			),
		close: () => driver.close(),
	};
}

export function createOcadoCdp(
	connect: ConnectPage,
	timings: SessionTimings = TIMINGS,
) {
	return defineAdapter<OcadoSettings>({
		slug: "ocado-cdp",
		settings: settingsSchema,
		transport: "browser",
		coverage: "partial",

		async *collect(ctx) {
			const seen = new Set<string>();
			for (const term of searchTerms(ctx.activeTypes)) {
				ctx.signal.throwIfAborted();
				const res = await ctx.http.request({
					url: searchUrl(term, ctx.settings.pageSize),
					headers: { accept: "application/json; charset=utf-8" },
				});
				if (res.status === 202)
					throw new ParseError(
						`search "${term}" answered 202: the AWS WAF challenge came back`,
					);
				if (res.status !== 200) {
					ctx.skip(`search "${term}" answered ${res.status}`);
					continue;
				}
				let json: unknown;
				try {
					json = JSON.parse(new TextDecoder().decode(res.body));
				} catch {
					throw new ParseError(`could not parse search "${term}": not JSON`);
				}
				const page = searchPage.parse(json);
				for (const group of page.productGroups)
					for (const item of group.decoratedProducts ?? []) {
						const parsed = productSchema.safeParse(item);
						const found = parsed.success ? observationsOf(parsed.data) : null;
						if (!parsed.success || found === null) {
							ctx.skip(`search "${term}": unreadable product`);
							continue;
						}
						if (seen.has(parsed.data.retailerProductId)) continue;
						seen.add(parsed.data.retailerProductId);
						yield* found;
					}
			}
		},

		fixtureKey(req) {
			const url = new URL(req.url);
			const term = url.searchParams.get("q");
			if (url.pathname !== SEARCH_PATH || !term) return null;
			return fixtureName(term);
		},

		async openBrowser(cdpUrl, signal) {
			signal.throwIfAborted();
			const driver = await connect(cdpUrl, { allowHosts: ALLOW_HOSTS });
			return openOcadoSession(driver, timings);
		},
	});
}

export const ocadoCdp = createOcadoCdp(connectPage);
