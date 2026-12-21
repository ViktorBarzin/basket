/**
 * `lidl-bg-offers`: lidl.bg's weekly offers (collect.lidl-both-countries,
 * research R6). Each run reads the home page, takes the current week's
 * campaign links (`/c/<slug>/a<id>`) from the hero block, and reads each
 * campaign page's items from its `data-grid-data` attributes with lidl-gb's
 * item parser, keeping any cookie the home page sets. A Product's code is
 * its IAN padded to 7 digits, the code of Lidl's rows in the gov file. The probe of 2026-12-21 found the items on the
 * page itself, with no `/q/api/search` path in it. Prices are in euros, for
 * the whole Chain (`storeKey` null), from a `leaflet` Source, so a fresh
 * gov-file In-store price wins where both exist.
 */
import { z } from "zod";

import { ParseError } from "../../collect/errors.server";
import { parseLidlData } from "../lidl-gb/parse.server";
import type { HttpRequest, SourceAdapter } from "../types.server";
import { gridItems } from "./parse.server";

const ORIGIN = "https://www.lidl.bg";
const TIME_ZONE = "Europe/Sofia";
const USER_AGENT =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const settings = z.object({
	maxCampaigns: z.number().int().positive().default(30),
});
type Settings = z.infer<typeof settings>;

/** The current week's campaign paths, from the hero block of the home page. */
export function currentCampaigns(html: string): string[] {
	const start = html.indexOf("AHeroStage__Body-Current");
	if (start < 0) return [];
	const end = html.indexOf("APageRoot__Section", start);
	const hero = html.slice(start, end < 0 ? undefined : end);
	const paths = new Set<string>();
	for (const m of hero.matchAll(/href="(\/c\/[^"?#]+\/a\d+)"/g))
		if (m[1]) paths.add(m[1]);
	return [...paths];
}

/** `name=value` pairs from Set-Cookie, for the later requests of the run. */
export function cookiesOf(
	setCookie: string | undefined,
): Record<string, string> {
	const out: Record<string, string> = {};
	if (!setCookie) return out;
	for (const part of setCookie.split(/,(?=\s*[^;,=\s]+=)/)) {
		const pair = part.split(";")[0]?.trim() ?? "";
		const eq = pair.indexOf("=");
		if (eq > 0) out[pair.slice(0, eq)] = pair.slice(eq + 1);
	}
	return out;
}

export const lidlBgOffers: SourceAdapter<Settings> = {
	slug: "lidl-bg-offers",
	settings,
	transport: "direct",
	coverage: "partial",
	async *collect(ctx) {
		const headers = {
			"User-Agent": USER_AGENT,
			"Accept-Language": "bg-BG,bg;q=0.9,en;q=0.8",
		};
		const home = await ctx.http.request({ url: `${ORIGIN}/`, headers });
		if (home.status !== 200)
			throw new ParseError(`home page: http ${home.status}`);
		const campaigns = currentCampaigns(new TextDecoder().decode(home.body));
		if (campaigns.length === 0)
			throw new ParseError("home page: no current-week campaigns");
		const cookies = cookiesOf(home.headers["set-cookie"]);

		const seen = new Set<string>();
		for (const path of campaigns.slice(0, ctx.settings.maxCampaigns)) {
			const page = await ctx.http.request({
				url: `${ORIGIN}${path}`,
				headers: { ...headers, Referer: `${ORIGIN}/` },
				cookies,
			});
			if (page.status !== 200) {
				ctx.skip(`campaign ${path}: http ${page.status}`);
				continue;
			}
			const items = gridItems(new TextDecoder().decode(page.body));
			if (items.length === 0) ctx.skip(`campaign ${path}: no items`);
			for (const value of items) {
				const read = parseLidlData(value, {
					timeZone: TIME_ZONE,
					codeBy: "ian",
				});
				if (read.kind === "skip") {
					ctx.skip(`campaign ${path}: ${read.reason}`);
					continue;
				}
				if (read.kind === "ignore") continue;
				const code = read.observations[0]?.product.code;
				if (code === undefined || seen.has(code)) continue;
				seen.add(code);
				yield* read.observations;
			}
		}
	},
	fixtureKey(req: HttpRequest) {
		const path = new URL(req.url).pathname;
		if (path === "/") return "home.html";
		const campaign = /^\/c\/[^/]+\/a(\d+)$/.exec(path);
		return campaign ? `campaign-a${campaign[1]}.html` : null;
	},
};
