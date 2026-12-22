/**
 * ms-plp: M&S Foodhall prices from `/food/_data/api/fetch-plp`, the listing
 * call of marksandspencer.com's food pages (research R4). M&S shows prices
 * only for a chosen Foodhall, set by the `MS_FOOD_STORE` cookie; the default
 * is Southbank Place (store 919, London SE1).
 *
 * Category-driven: each run lists the categories in `settings.categories`,
 * up to `maxPages` pages each. A category may name one Product type
 * (`typeSlug`); its Products then carry that type as a hint, which
 * types.assign may still change (`fixed: false`). A Product with no price is
 * not stocked by the Foodhall and is passed over. The price text "£1.25" is
 * a Shelf price; two amounts are a Promo price plus a Shelf price.
 *
 * The photo (product.photo): `imageUrl` is a file name such as
 * "fc188b10deee7480e1d6593365def984.jpg" on M&S's image service, which its
 * own product pages load as `.../image/upload/w_320,q_auto,c_fill,f_auto/<file>`
 * (seen on 2026-12-22). Basket asks for the same 320 px width.
 */
import { z } from "zod";

import { photoUrl } from "#/lib/photo";
import { ParseError } from "#/server/collect/errors.server";
import {
	defineAdapter,
	type HttpResponse,
	type Observation,
} from "../types.server";

const PLP = "https://www.marksandspencer.com/food/_data/api/fetch-plp";

/** Dairy's subcategories, read from /food/l/dairy on 2026-12-21. */
const DAIRY = [
	{ id: "SubCategory_48125846", name: "Butter" },
	{ id: "SubCategory_48126043", name: "Cheese" },
	{ id: "SubCategory_48128003", name: "Cream" },
	{ id: "SubCategory_48128163", name: "Milk" },
	{ id: "SubCategory_48128428", name: "Milk Alternatives" },
	{ id: "SubCategory_48128691", name: "Yogurt" },
];

const PHOTOS =
	"https://assets.digitalcontent.marksandspencer.app/image/upload/w_320,q_auto,c_fill,f_auto/";
const PHOTO_FILE = /^[\w-]+\.(?:jpe?g|png|webp)$/i;

const settings = z.object({
	storeId: z.string().default("919"),
	storeName: z.string().default("SOUTHBANK PLACE"),
	categories: z
		.array(
			z.object({
				id: z.string(),
				name: z.string(),
				typeSlug: z.string().optional(),
			}),
		)
		.default(DAIRY),
	maxPages: z.number().int().min(1).max(20).default(5),
});

const item = z.object({
	id: z.string(),
	title: z.string(),
	weight: z.string().nullish(),
	brand: z.string().nullish(),
	price: z.string().nullish(),
	unitPrice: z.string().nullish(),
	seoUrl: z.string().nullish(),
	/** A broken photo field drops the photo, never the prices. */
	imageUrl: z.string().nullish().catch(null),
	isRanged: z.boolean().nullish(),
});

const answer = z.object({
	pagination: z.object({
		totalPages: z.number().int(),
		totalItems: z.number().int(),
	}),
	productLists: z.record(z.string(), z.array(z.unknown())),
});

const AMOUNT = /£\s*(\d+(?:\.\d{1,2})?)|(\d+)p\b/g;

function amounts(text: string): number[] {
	return [...text.matchAll(AMOUNT)].map((m) =>
		m[1] ? Math.round(Number(m[1]) * 100) : Number(m[2]),
	);
}

/** The 320 px photo of an item's `imageUrl` file name (product.photo). */
function photoOf(imageUrl: string | null | undefined): string | null {
	const file = imageUrl?.trim() ?? "";
	return PHOTO_FILE.test(file) ? photoUrl(`${PHOTOS}${file}`) : null;
}

function readJson(res: HttpResponse): unknown {
	if (res.status !== 200)
		throw new Error(`marksandspencer.com answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError("marksandspencer.com answer is not JSON");
	}
}

type Read =
	| { kind: "ok"; observations: Observation[] }
	| { kind: "skip"; reason: string }
	| { kind: "unstocked" };

export function readMsItem(
	raw: unknown,
	typeHint: Observation["typeHint"],
): Read {
	const parsed = item.safeParse(raw);
	if (!parsed.success)
		return { kind: "skip", reason: `item: ${parsed.error.issues[0]?.message}` };
	const i = parsed.data;
	if (!i.price) return { kind: "unstocked" };
	const found = amounts(i.price).filter((a) => a > 0);
	if (found.length === 0 || found.length > 2)
		return { kind: "skip", reason: `price text "${i.price}"` };
	const product: Observation["product"] = {
		code: i.id,
		name: i.title,
		raw: {
			id: i.id,
			seoUrl: i.seoUrl ?? null,
			unitPriceText: i.unitPrice ?? null,
		},
	};
	if (i.weight) product.sizeText = i.weight;
	if (i.brand) product.brand = i.brand;
	const photo = photoOf(i.imageUrl);
	if (photo) product.imageUrl = photo;
	const make = (
		kind: Observation["kind"],
		amountMinor: number,
	): Observation => {
		const o: Observation = { product, storeKey: null, kind, amountMinor };
		if (typeHint) o.typeHint = typeHint;
		return o;
	};
	const low = Math.min(...found);
	const high = Math.max(...found);
	return {
		kind: "ok",
		observations:
			low < high
				? [make("promo", low), make("shelf", high)]
				: [make("shelf", low)],
	};
}

export const msPlp = defineAdapter({
	slug: "ms-plp",
	settings,
	transport: "impersonate",
	coverage: "partial",
	async *collect(ctx) {
		const cookie = encodeURIComponent(
			JSON.stringify({
				id: ctx.settings.storeId,
				name: ctx.settings.storeName,
			}),
		);
		const seen = new Set<string>();
		for (const category of ctx.settings.categories) {
			const type = category.typeSlug
				? ctx.activeTypes.find((t) => t.slug === category.typeSlug)
				: undefined;
			const hint = type ? { productTypeId: type.id, fixed: false } : undefined;
			for (let pageNo = 1; pageNo <= ctx.settings.maxPages; pageNo += 1) {
				const url = new URL(PLP);
				url.search = new URLSearchParams({
					categoryId: category.id,
					page: String(pageNo),
				}).toString();
				const res = await ctx.http.request({
					url: url.toString(),
					headers: {
						accept: "application/json",
						"accept-language": "en-GB,en;q=0.9",
						referer: "https://www.marksandspencer.com/food",
					},
					cookies: { MS_FOOD_STORE: cookie },
				});
				if (res.status === 404) {
					ctx.skip(`category ${category.id} page ${pageNo} answered 404`);
					break;
				}
				const page = answer.parse(readJson(res));
				for (const list of Object.values(page.productLists))
					for (const raw of list) {
						const read = readMsItem(raw, hint);
						if (read.kind === "unstocked") continue;
						if (read.kind === "skip") {
							ctx.skip(read.reason);
							continue;
						}
						const code = read.observations[0]?.product.code ?? "";
						if (seen.has(code)) continue;
						seen.add(code);
						yield* read.observations;
					}
				if (pageNo >= page.pagination.totalPages) break;
			}
		}
	},
	fixtureKey(req) {
		const url = new URL(req.url);
		if (url.origin + url.pathname !== PLP) return null;
		const id = url.searchParams.get("categoryId");
		const pageNo = url.searchParams.get("page");
		if (!id || !pageNo || !/^[\w-]+$/.test(id) || !/^\d+$/.test(pageNo))
			return null;
		return `plp-${id}-p${pageNo}.json`;
	},
});
