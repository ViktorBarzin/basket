/**
 * One Glovo store as a Source (collect.bg-online-shops): the store page
 * once, then each category the page links, from api.glovoapp.com with the
 * city code header Glovo asks for. Prices are Online prices for the whole
 * Chain (`storeKey` null). A category that answers anything but 200 is
 * skipped and counted. Only the first section of a category comes back
 * inline; later sections are `CONTENT_PLACEHOLDER`s behind
 * `/content/partial`, which no probe has captured yet, so they are not read.
 */
import { z } from "zod";

import { ParseError } from "../../collect/errors.server";
import type { HttpRequest, SourceAdapter } from "../types.server";
import {
	categoryTiles,
	observationsOfTile,
	readStorePage,
	readTile,
} from "./parse.server";

const USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export interface GlovoStore {
	slug: string;
	/** The store page slug, such as `kaufland-sof`. */
	storeSlug: string;
}

function readJson(body: Uint8Array, what: string): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(body));
	} catch {
		throw new ParseError(`${what}: not JSON`);
	}
}

/** The fixture of a category: `category-<name>.json` from the link's last part. */
function categoryFixture(url: URL): string | null {
	const link = url.searchParams.get("link");
	const last = link
		?.split("/")
		.at(-1)
		?.replace(/-c\.\d+$/, "");
	return last ? `category-${last}.json` : null;
}

export function createGlovoAdapter(store: GlovoStore) {
	const settings = z.object({
		storeSlug: z.string().default(store.storeSlug),
		citySlug: z.string().default("sofia"),
		cityCode: z.string().default("SOF"),
		maxCategories: z.number().int().positive().default(250),
	});
	type Settings = z.infer<typeof settings>;

	const adapter: SourceAdapter<Settings> = {
		slug: store.slug,
		settings,
		transport: "direct",
		coverage: "partial",
		async *collect(ctx) {
			const s = ctx.settings;
			const res = await ctx.http.request({
				url: `https://glovoapp.com/bg/bg/${s.citySlug}/stores/${s.storeSlug}`,
				headers: {
					"User-Agent": USER_AGENT,
					"Accept-Language": "bg-BG,bg;q=0.9",
				},
			});
			if (res.status !== 200)
				throw new ParseError(`store page ${s.storeSlug}: http ${res.status}`);
			const page = readStorePage(new TextDecoder().decode(res.body));
			if (!page)
				throw new ParseError(`store page ${s.storeSlug}: no store ids`);

			const seen = new Set<string>();
			function* fromTiles(tiles: readonly unknown[]) {
				for (const value of tiles) {
					const t = readTile(value);
					if (!t) {
						ctx.skip("unreadable tile");
						continue;
					}
					const obs = observationsOfTile(t);
					const code = obs[0]?.product.code;
					if (!code) {
						ctx.skip(`tile ${t.data.id}: no price`);
						continue;
					}
					if (seen.has(code)) continue;
					seen.add(code);
					yield* obs;
				}
			}

			yield* fromTiles(page.tiles);
			for (const path of page.categories.slice(0, s.maxCategories)) {
				const answer = await ctx.http.request({
					url: `https://api.glovoapp.com${path}`,
					headers: {
						Accept: "application/json",
						"User-Agent": USER_AGENT,
						"glovo-location-city-code": page.cityCode ?? s.cityCode,
						"glovo-language-code": "bg",
					},
				});
				if (answer.status !== 200) {
					ctx.skip(`category ${path}: http ${answer.status}`);
					continue;
				}
				yield* fromTiles(
					categoryTiles(readJson(answer.body, `category ${path}`)),
				);
			}
		},
		fixtureKey(req: HttpRequest) {
			const url = new URL(req.url);
			if (url.hostname === "glovoapp.com" && url.pathname.includes("/stores/"))
				return "store.html";
			if (url.hostname === "api.glovoapp.com") return categoryFixture(url);
			return null;
		},
	};
	return adapter;
}
