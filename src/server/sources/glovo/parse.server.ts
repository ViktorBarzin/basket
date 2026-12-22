/**
 * Glovo's grocery data, shared by glovo-kaufland, glovo-billa and
 * glovo-fantastico (research R13). A store page
 * (`glovoapp.com/bg/bg/sofia/stores/<slug>`) is a Next.js page whose
 * payload, in `self.__next_f.push([1,"..."])` scripts, names the store and
 * address ids, the category links and a few carousels of product tiles. A
 * category link answers JSON from `api.glovoapp.com` with more tiles. A
 * tile's `externalId` is the Chain's own product code (Kaufland's 8 digits,
 * Billa's and Fantastico's codes), the same code the gov file uses.
 */
import { z } from "zod";

import type { Observation } from "../types.server";

const PUSH = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;

/** The joined Next.js payload of a page. */
export function pagePayload(html: string): string {
	let out = "";
	for (const m of html.matchAll(PUSH)) {
		const text: unknown = JSON.parse(m[1] ?? '""');
		if (typeof text === "string") out += text;
	}
	return out;
}

/** The JSON object that starts at `start` in `text`, by brace matching. */
function objectAt(text: string, start: number): string | null {
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let i = start; i < text.length; i += 1) {
		const c = text[i];
		if (inString) {
			if (escaped) escaped = false;
			else if (c === "\\") escaped = true;
			else if (c === '"') inString = false;
		} else if (c === '"') inString = true;
		else if (c === "{") depth += 1;
		else if (c === "}") {
			depth -= 1;
			if (depth === 0) return text.slice(start, i + 1);
		}
	}
	return null;
}

const promotion = z.object({
	price: z.number().positive().optional(),
	isPrime: z.boolean().optional(),
	type: z.string().optional(),
});

const tile = z.object({
	type: z.literal("PRODUCT_TILE"),
	data: z.object({
		id: z.union([z.string(), z.number()]),
		externalId: z.string().optional(),
		storeProductId: z.string().optional(),
		name: z.string(),
		price: z.number(),
		promotions: z.array(promotion).optional(),
		/** product.photo: the tile's photo on Glovo's image host; an odd value only loses it. */
		imageUrl: z.string().optional().catch(undefined),
	}),
	actions: z.array(z.unknown()).optional(),
});
export type GlovoTile = z.infer<typeof tile>;

const impression = z.object({
	data: z.object({
		events: z.array(
			z.object({ data: z.object({ eans: z.string().optional() }) }),
		),
	}),
});

/** A tile, or null when it is not one Basket can read. */
export function readTile(value: unknown): GlovoTile | null {
	const parsed = tile.safeParse(value);
	return parsed.success ? parsed.data : null;
}

export interface StorePage {
	storeId: string;
	addressId: string;
	cityCode: string | null;
	/** API paths of the categories, `/v4/stores/.../content/main?...&link=<group>/<category>`. */
	categories: string[];
	tiles: unknown[];
}

const STORE_IDS = /\/v4\/stores\/(\d+)\/addresses\/(\d+)\//;
const CATEGORY_PATH =
	/"path":"(\/v4\/stores\/\d+\/addresses\/\d+\/content\/main\?nodeType=DEEP_LINK&link=[^"#]+)"/g;
const TILE_START = /\{"type":"PRODUCT_TILE"/g;

/** A store page's ids, category links and tiles; null when it names no store. */
export function readStorePage(html: string): StorePage | null {
	const payload = pagePayload(html);
	const ids = STORE_IDS.exec(payload);
	if (!ids?.[1] || !ids[2]) return null;
	const categories = new Set<string>();
	for (const m of payload.matchAll(CATEGORY_PATH)) {
		const path = m[1] ?? "";
		const link = path.split("link=")[1] ?? "";
		// A category sits under a group: "<group>-sc.<id>/<category>-c.<id>".
		if (link.includes("/")) categories.add(path);
	}
	const tiles: unknown[] = [];
	for (const m of payload.matchAll(TILE_START)) {
		const text = objectAt(payload, m.index ?? 0);
		if (text) tiles.push(JSON.parse(text));
	}
	return {
		storeId: ids[1],
		addressId: ids[2],
		cityCode:
			/"cityCode":"([a-z]{3})"/i.exec(payload)?.[1]?.toUpperCase() ?? null,
		categories: [...categories].sort(),
		tiles,
	};
}

const categoryAnswer = z.object({
	data: z.object({
		body: z.array(
			z.object({
				type: z.string(),
				data: z
					.object({ elements: z.array(z.unknown()).optional() })
					.optional(),
			}),
		),
	}),
});

/** The tiles of one category answer; throws (ZodError) when it is not one. */
export function categoryTiles(body: unknown): unknown[] {
	const answer = categoryAnswer.parse(body);
	return answer.data.body.flatMap((section) =>
		(section.data?.elements ?? []).filter(
			(e) =>
				typeof e === "object" &&
				e !== null &&
				"type" in e &&
				e.type === "PRODUCT_TILE",
		),
	);
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "Верея Прясно мляко 3% кутия 1L \ 00400228" without the code Glovo appends. */
export function cleanName(name: string, code: string): string {
	let out = name.trim();
	if (code) out = out.replace(new RegExp(`${escapeRegExp(code)}$`), "");
	return out.replace(/[\s\\/-]+$/, "").trim();
}

/** The first EAN of the tile's impression event, as 13 digits when it has a leading 0. */
export function eanOf(t: GlovoTile): string | null {
	for (const action of t.actions ?? []) {
		const parsed = impression.safeParse(action);
		if (!parsed.success) continue;
		for (const event of parsed.data.data.events) {
			const first = event.data.eans?.split(",")[0]?.trim();
			if (first && /^\d{8,14}$/.test(first))
				return first.length === 14 && first.startsWith("0")
					? first.slice(1)
					: first;
		}
	}
	return null;
}

const minor = (euros: number) => Math.round(euros * 100);

/** The tile's Shelf price and, for a promotion open to anyone, its Promo price. */
export function observationsOfTile(t: GlovoTile): Observation[] {
	const code =
		t.data.externalId?.trim() ||
		t.data.storeProductId?.trim() ||
		String(t.data.id);
	const shelf = minor(t.data.price);
	if (shelf <= 0) return [];
	const ean = eanOf(t);
	const imageUrl = t.data.imageUrl?.trim();
	const base = {
		product: {
			code,
			name: cleanName(t.data.name, code),
			...(ean ? { ean } : {}),
			...(imageUrl ? { imageUrl } : {}),
			raw: { id: String(t.data.id), externalId: code, name: t.data.name, ean },
		},
		storeKey: null,
	};
	const out: Observation[] = [{ ...base, kind: "shelf", amountMinor: shelf }];
	// Glovo Prime prices need Glovo's own membership, not the Chain's card: left out.
	const promo = (t.data.promotions ?? []).find(
		(p) => p.isPrime !== true && p.price !== undefined,
	);
	if (promo?.price !== undefined && minor(promo.price) < shelf)
		out.push({ ...base, kind: "promo", amountMinor: minor(promo.price) });
	return out;
}
