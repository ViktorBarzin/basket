/**
 * `ebag`: eBag's online prices (collect.bg-online-shops, research R13),
 * from the JSON its web app reads, `GET /categories/<id>/products/json?page=<n>`
 * (a Django REST Framework page: `count`, `next`, `results`). The probe of
 * 2026-12-21 answered 200 with no cookie or token. Each run reads the
 * configured food categories page by page until `next` is null. Prices are
 * per Chain (`storeKey` null) and Online prices; `product_code` is eBag's
 * own code, the same one its gov-file CSV uses.
 */
import { z } from "zod";

import { ParseError } from "../../collect/errors.server";
import type { HttpRequest, Observation, SourceAdapter } from "../types.server";

/**
 * eBag category ids of the staples behind the КЗП types (2026-12-21 tree):
 * fresh milk, yoghurt, yellow cheese, curd, whole chicken, chicken, pork,
 * frozen fish, lentils, red beans, rice, spaghetti, sugar, flour, sunflower
 * oil, wine and apple vinegar, lyutenitsa, oranges, apples, tomatoes,
 * carrots, cucumbers, garlic, potatoes, biscuits, croissants, coffee beans,
 * herbal tea, mineral water, lager, white and red wine, toilet paper, filo
 * pastry and bread.
 */
export const EBAG_CATEGORIES: readonly number[] = [
	1608, 1602, 1806, 1826, 1708, 4346, 1771, 2076, 285, 3820, 5429, 364, 5439,
	3153, 629, 5850, 5849, 5181, 3644, 3649, 2841, 1457, 1508, 3659, 2863, 3744,
	316, 327, 3765, 566, 2820, 562, 563, 421, 1923, 3693,
];

const settings = z.object({
	categoryIds: z
		.array(z.number().int().positive())
		.default([...EBAG_CATEGORIES]),
	maxPagesPerCategory: z.number().int().positive().default(10),
});
type Settings = z.infer<typeof settings>;

const money = z.string().regex(/^\d+(?:\.\d+)?$/);

const ebagProduct = z.object({
	id: z.number().int(),
	name: z.string(),
	unit_weight_text: z.string().nullish(),
	price_eur: money.nullish(),
	price_promo_eur: money.nullish(),
	promo_period: z.string().nullish(),
	product_code: z.string().nullish(),
	brand: z.object({ name: z.string() }).nullish(),
	seo_category: z.string().nullish(),
	status: z.number().int().nullish(),
	/** The id of the product's main photo; an odd value only loses the photo. */
	main_image_id: z.number().int().positive().nullish().catch(null),
});
export type EbagProduct = z.infer<typeof ebagProduct>;

const ebagPage = z.object({
	count: z.number().int(),
	next: z.string().nullable(),
	results: z.array(z.unknown()),
});

/** A page of one category; each product is checked on its own. */
export function parsePage(body: unknown): {
	count: number;
	next: string | null;
	results: EbagProduct[];
	unreadable: number;
} {
	const page = ebagPage.parse(body);
	const results: EbagProduct[] = [];
	let unreadable = 0;
	for (const item of page.results) {
		const parsed = ebagProduct.safeParse(item);
		if (parsed.success) results.push(parsed.data);
		else unreadable += 1;
	}
	return { count: page.count, next: page.next, results, unreadable };
}

const PERIOD = /^(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})$/;

/** "17/12/2026 - 23/12/2026" as ISO dates; nothing for anything else. */
export function promoDates(period: string | null | undefined): {
	validFrom?: string;
	validTo?: string;
} {
	const m = period ? PERIOD.exec(period.trim()) : null;
	if (!m) return {};
	return {
		validFrom: `${m[3]}-${m[2]}-${m[1]}`,
		validTo: `${m[6]}-${m[5]}-${m[4]}`,
	};
}

const ORIGIN = "https://ebag.bg";

const minor = (text: string) => Math.round(Number(text) * 100);

/**
 * product.photo: eBag's web app shows a product's photo at
 * `/products/images/<main_image_id>/<width>/webp`; 200 px is its list size.
 */
function photoOf(imageId: number | null | undefined): string | undefined {
	return imageId ? `${ORIGIN}/products/images/${imageId}/200/webp` : undefined;
}

export function observationsOfProduct(p: EbagProduct): Observation[] {
	if (!p.price_eur) return [];
	const shelf = minor(p.price_eur);
	const imageUrl = photoOf(p.main_image_id);
	const base = {
		product: {
			code: p.product_code?.trim() || `ebag-${p.id}`,
			name: p.name.trim(),
			...(p.brand?.name ? { brand: p.brand.name } : {}),
			...(p.unit_weight_text ? { sizeText: p.unit_weight_text } : {}),
			...(imageUrl ? { imageUrl } : {}),
			raw: {
				id: p.id,
				product_code: p.product_code ?? null,
				name: p.name,
				unit_weight_text: p.unit_weight_text ?? null,
				seo_category: p.seo_category ?? null,
			},
		},
		storeKey: null,
	};
	const out: Observation[] = [{ ...base, kind: "shelf", amountMinor: shelf }];
	if (p.price_promo_eur) {
		const promo = minor(p.price_promo_eur);
		if (promo > 0 && promo < shelf)
			out.push({
				...base,
				kind: "promo",
				amountMinor: promo,
				...promoDates(p.promo_period),
			});
	}
	return out;
}

function readJson(body: Uint8Array, what: string): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError(`${what}: not JSON`);
	}
}

const categoryUrl = (id: number, page: number) =>
	`${ORIGIN}/categories/${id}/products/json?page=${page}`;

const HEADERS = {
	Accept: "application/json, text/plain, */*",
	"X-Requested-With": "XMLHttpRequest",
	"User-Agent":
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

export const ebag: SourceAdapter<Settings> = {
	slug: "ebag",
	settings,
	transport: "direct",
	coverage: "partial",
	async *collect(ctx) {
		const seen = new Set<number>();
		for (const id of ctx.settings.categoryIds) {
			for (let n = 1; n <= ctx.settings.maxPagesPerCategory; n += 1) {
				const res = await ctx.http.request({
					url: categoryUrl(id, n),
					headers: HEADERS,
				});
				if (res.status !== 200) {
					ctx.skip(`category ${id} page ${n}: http ${res.status}`);
					break;
				}
				const page = parsePage(readJson(res.body, `category ${id} page ${n}`));
				for (let i = 0; i < page.unreadable; i += 1)
					ctx.skip(`category ${id}: unreadable product`);
				for (const p of page.results) {
					if (seen.has(p.id)) continue;
					seen.add(p.id);
					const obs = observationsOfProduct(p);
					if (obs.length === 0) ctx.skip(`product ${p.id}: no price`);
					yield* obs;
				}
				if (page.next === null) break;
			}
		}
	},
	fixtureKey(req: HttpRequest) {
		const url = new URL(req.url);
		const m = /^\/categories\/(\d+)\/products\/json$/.exec(url.pathname);
		if (!m) return null;
		return `category-${m[1]}-page-${url.searchParams.get("page") ?? "1"}.json`;
	},
};
