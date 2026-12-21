/**
 * lidl-gb-leaflet: Lidl GB's weekly leaflets, the fallback for lidl-gb
 * (research R6, collect.lidl-both-countries). Source kind `leaflet`: the
 * comparison query uses these Prices only where no other kind has a fresh
 * Price for the type.
 *
 * Each run reads the Schwarz leaflet overview once. Of the "Lidl Weekly"
 * flyers still valid on the run date it takes one per week, the first
 * listed (Lidl lists three regional copies a week; the first is England's,
 * marked "ENG" on its pages). For a flyer not read before, it asks the fetch
 * sidecar's `/pdf/pages` for the PDF and its page text in one request,
 * sends each page to Claude (`leaflet.offers`), and keeps the PDF at
 * `leaflets/lidl-gb/<flyer id>.pdf` and the offers beside it. A flyer read
 * before yields its kept offers with no request and no Claude call, so a day
 * with no new flyer is `ok` while a flyer is valid.
 *
 * Offers have no Lidl code, so a Product's code is its name and pack size
 * in lower case. Prices run to the leaflet's end date unless the page
 * prints dates for the offer.
 */
import { z } from "zod";

import { ParseError, SourceBlocked } from "#/server/collect/errors.server";
import { BLOCKING_STATUSES } from "#/server/collect/http.server";
import { collectRoutes } from "#/server/env.server";
import {
	type CollectContext,
	defineAdapter,
	type HttpResponse,
	type Observation,
	type SourceAdapter,
} from "../types.server";
import { leafletOffers, type Offer, offer } from "./offers.server";

const OVERVIEW = "https://endpoints.leaflets.schwarz/v4/overview";
const ARCHIVE_PREFIX = "leaflets/lidl-gb/";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const settings = z.object({
	locale: z.string().default("lidl/en-GB"),
	flyerTitle: z.string().default("Lidl Weekly"),
});

type Settings = z.infer<typeof settings>;

const flyer = z.object({
	id: z.string().regex(/^[\w-]+$/),
	title: z.string(),
	pdfUrl: z.string().startsWith("https://"),
	offerStartDate: z.string().regex(ISO_DATE),
	offerEndDate: z.string().regex(ISO_DATE),
});

type Flyer = z.infer<typeof flyer>;

const overview = z.object({
	categories: z.array(
		z.object({
			subcategories: z.array(z.object({ flyers: z.array(z.unknown()) })),
		}),
	),
});

const pdfPages = z.object({
	status: z.number().int(),
	pdf_base64: z.string(),
	pages: z.array(
		z.object({
			index: z.number().int(),
			text: z.string(),
			jpeg_base64: z.string().nullable(),
		}),
	),
});

const kept = z.object({ flyerId: z.string(), offers: z.array(offer) });

function readJson(res: HttpResponse, what: string): unknown {
	if (res.status !== 200) throw new Error(`${what} answered ${res.status}`);
	try {
		return JSON.parse(new TextDecoder().decode(res.body));
	} catch {
		throw new ParseError(`${what} is not JSON`);
	}
}

/** One flyer per week: the first valid one listed for each date range. */
export function pickFlyers(
	raw: z.infer<typeof overview>,
	title: string,
	forDate: string,
): Flyer[] {
	const byWeek = new Map<string, Flyer>();
	for (const category of raw.categories)
		for (const sub of category.subcategories)
			for (const entry of sub.flyers) {
				const parsed = flyer.safeParse(entry);
				if (!parsed.success) continue;
				const f = parsed.data;
				if (f.title !== title || f.offerEndDate < forDate) continue;
				const week = `${f.offerStartDate}/${f.offerEndDate}`;
				if (!byWeek.has(week)) byWeek.set(week, f);
			}
	return [...byWeek.values()];
}

function productCode(o: Offer): string {
	const words = `${o.name} ${o.unit_text ?? ""}`
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[^a-z0-9.]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return words.slice(0, 160);
}

function minor(pounds: number | null | undefined): number | null {
	return pounds !== null && pounds !== undefined && pounds > 0
		? Math.round(pounds * 100)
		: null;
}

export function offerObservations(o: Offer, f: Flyer): Observation[] {
	const product: Observation["product"] = {
		code: productCode(o),
		name: o.name,
		raw: { flyerId: f.id, offer: o },
	};
	if (o.unit_text) product.sizeText = o.unit_text;
	const validFrom = o.valid_from ?? f.offerStartDate;
	const validTo = o.valid_to ?? f.offerEndDate;
	const make = (
		kind: Observation["kind"],
		amountMinor: number,
	): Observation => ({
		product,
		storeKey: null,
		kind,
		amountMinor,
		validFrom,
		validTo,
	});
	const price = minor(o.price);
	if (price === null) return [];
	const was = minor(o.was_price);
	const regular = was !== null && was > price ? was : null;
	if (o.lidl_plus)
		return regular === null
			? [make("card", price)]
			: [make("card", price), make("shelf", regular)];
	return regular === null
		? [make("shelf", price)]
		: [make("promo", price), make("shelf", regular)];
}

export interface LeafletDeps {
	/** The fetch sidecar's base URL, for `/pdf/pages`. */
	sidecarUrl(): string;
}

/**
 * One flyer: the PDF and its page text from the sidecar in one request,
 * then one `leaflet.offers` call per page that has text or an image. Null
 * when the sidecar itself answers anything but 200: the flyer is skipped
 * and counted, and the next run tries it again.
 */
async function readFlyer(
	ctx: CollectContext<Settings>,
	deps: LeafletDeps,
	f: Flyer,
): Promise<{ pdf: Uint8Array; offers: Offer[] } | null> {
	const answer = await ctx.http.request({
		url: `${deps.sidecarUrl().replace(/\/+$/, "")}/pdf/pages`,
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			url: f.pdfUrl,
			egress: ctx.egress,
			timeout_s: 60,
		}),
	});
	if (answer.status !== 200) {
		ctx.skip(`flyer ${f.id}: sidecar answered ${answer.status}`);
		return null;
	}
	const read = pdfPages.parse(readJson(answer, "sidecar /pdf/pages"));
	if (BLOCKING_STATUSES.has(read.status))
		throw new SourceBlocked(read.status, f.pdfUrl);
	if (read.status !== 200)
		throw new Error(`leaflet PDF answered ${read.status}`);
	const offers: Offer[] = [];
	for (const page of read.pages) {
		if (!page.text.trim() && !page.jpeg_base64) continue;
		const result = await leafletOffers(
			ctx.claude,
			{ text: page.text, jpegBase64: page.jpeg_base64 },
			{
				validFrom: f.offerStartDate,
				validTo: f.offerEndDate,
				pageIndex: page.index,
			},
			ctx.signal,
		);
		for (let i = 0; i < result.unreadable; i += 1)
			ctx.skip(`unreadable offer on page ${page.index}`);
		offers.push(...result.offers);
	}
	return {
		pdf: Uint8Array.from(Buffer.from(read.pdf_base64, "base64")),
		offers,
	};
}

export function createLidlGbLeaflet(
	deps: LeafletDeps,
): SourceAdapter<Settings> {
	return defineAdapter({
		slug: "lidl-gb-leaflet",
		settings,
		transport: "direct",
		coverage: "partial",
		async *collect(ctx) {
			const url = new URL(OVERVIEW);
			url.search = new URLSearchParams({
				client_locale: ctx.settings.locale,
				region_id: "0",
			}).toString();
			const res = await ctx.http.request({
				url: url.toString(),
				headers: { accept: "application/json" },
			});
			const flyers = pickFlyers(
				overview.parse(readJson(res, "leaflet overview")),
				ctx.settings.flyerTitle,
				ctx.forDate,
			);
			const seen = new Set<string>();
			for (const f of flyers) {
				const offersKey = `${ARCHIVE_PREFIX}${f.id}.offers.json`;
				const stored = await ctx.archive.get(offersKey);
				let offers: Offer[];
				if (stored !== null) {
					offers = kept.parse(
						JSON.parse(new TextDecoder().decode(stored)),
					).offers;
				} else {
					const read = await readFlyer(ctx, deps, f);
					if (read === null) continue;
					offers = read.offers;
					await ctx.archive.put(
						offersKey,
						new TextEncoder().encode(JSON.stringify({ flyerId: f.id, offers })),
						"application/json",
					);
					await ctx.archive.put(
						`${ARCHIVE_PREFIX}${f.id}.pdf`,
						read.pdf,
						"application/pdf",
					);
				}
				for (const o of offers) {
					const observations = offerObservations(o, f);
					const code = observations[0]?.product.code;
					if (code === undefined) {
						ctx.skip(`offer "${o.name}" has no price`);
						continue;
					}
					if (seen.has(code)) continue;
					seen.add(code);
					yield* observations;
				}
			}
		},
		fixtureKey(req) {
			const url = new URL(req.url);
			if (url.origin + url.pathname === OVERVIEW) return "overview.json";
			if (url.pathname !== "/pdf/pages" || !req.body) return null;
			const { url: pdfUrl } = JSON.parse(req.body) as { url?: string };
			const id = pdfUrl?.match(/\/pdfs\/([\w-]+)\//)?.[1];
			return id ? `pdf-pages-${id}.json` : null;
		},
	});
}

/** The registered adapter: the sidecar from the worker's env. */
export const lidlGbLeaflet = createLidlGbLeaflet({
	sidecarUrl: () => collectRoutes().fetchSidecarUrl ?? "http://127.0.0.1:8081",
});
