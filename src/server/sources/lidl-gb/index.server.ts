/**
 * lidl-gb: Lidl UK's own online food range, the primary UK Lidl source
 * (research R6, collect.lidl-both-countries). Category-driven: each run
 * lists the Food & Drink category (`10068374`) of lidl.co.uk's search
 * service, 1,000 items a page, until `offset >= numFound` or 5 requests.
 * Coverage `partial`: a Product missing from the listing closes nothing.
 * Lidl UK answers a plain GET 401, so the Source goes through the curl_cffi
 * sidecar with the probe's headers.
 */
import { z } from "zod";

import { ParseError } from "#/server/collect/errors.server";
import { defineAdapter, type HttpResponse } from "../types.server";
import { lidlListing, parseLidlItem } from "./parse.server";

const SEARCH = "https://www.lidl.co.uk/q/api/search";
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
const HEADERS = {
	accept: "application/json, text/plain, */*",
	"accept-language": "en-GB,en;q=0.9",
	referer: "https://www.lidl.co.uk/",
};

const settings = z.object({ categoryId: z.string().default("10068374") });

function listingUrl(categoryId: string, offset: number): string {
	const url = new URL(SEARCH);
	url.search = new URLSearchParams({
		assortment: "GB",
		locale: "en_GB",
		version: "v2.0.0",
		"category.id": categoryId,
		offset: String(offset),
		fetchsize: String(PAGE_SIZE),
	}).toString();
	return url.toString();
}

function readJson(res: HttpResponse, what: string): unknown {
	if (res.status !== 200) throw new Error(`${what} answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError(`${what} is not JSON`);
	}
}

export const lidlGb = defineAdapter({
	slug: "lidl-gb",
	settings,
	transport: "impersonate",
	coverage: "partial",
	async *collect(ctx) {
		const seen = new Set<string>();
		for (let page = 0, offset = 0; page < MAX_PAGES; page += 1) {
			const res = await ctx.http.request({
				url: listingUrl(ctx.settings.categoryId, offset),
				headers: HEADERS,
			});
			const listing = lidlListing.parse(readJson(res, "lidl.co.uk search"));
			for (const raw of listing.items) {
				const read = parseLidlItem(raw, { timeZone: "Europe/London" });
				if (read.kind === "ignore") continue;
				if (read.kind === "skip") {
					ctx.skip(read.reason);
					continue;
				}
				const code = read.observations[0]?.product.code ?? "";
				if (seen.has(code)) continue;
				seen.add(code);
				yield* read.observations;
			}
			offset += PAGE_SIZE;
			if (listing.items.length === 0 || offset >= listing.numFound) break;
		}
	},
	fixtureKey(req) {
		const url = new URL(req.url);
		if (url.origin + url.pathname !== SEARCH) return null;
		return url.searchParams.get("offset") === "0" ? "search-milk.json" : null;
	},
});
