/**
 * The rows the seed writes (seed.server.ts): Countries, Chains, Sources and
 * the watched settlement. A new Source is one entry in `seedSources` plus its
 * adapter under src/server/sources/<slug>/ (contracts/source-adapter.md).
 * Product types come from data/kzp-categories.json and data/uk-staples.json.
 */
import type {
	SourceCoverage,
	SourceKind,
	SourceTransport,
} from "./schema.server";

export interface SeedCountry {
	code: "GB" | "BG";
	currency: "GBP" | "EUR";
	timeZone: string;
}

export const seedCountries: readonly SeedCountry[] = [
	{ code: "GB", currency: "GBP", timeZone: "Europe/London" },
	{ code: "BG", currency: "EUR", timeZone: "Europe/Sofia" },
];

export interface SeedChain {
	country: "GB" | "BG";
	slug: string;
	name: string;
	loyaltyCardName: string | null;
	kzpEik: string | null;
}

export const seedChains: readonly SeedChain[] = [
	{
		country: "GB",
		slug: "tesco",
		name: "Tesco",
		loyaltyCardName: "Clubcard",
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "sainsburys",
		name: "Sainsbury's",
		loyaltyCardName: "Nectar",
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "asda",
		name: "Asda",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "morrisons",
		name: "Morrisons",
		loyaltyCardName: "More Card",
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "aldi",
		name: "Aldi",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "waitrose",
		name: "Waitrose",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "ocado",
		name: "Ocado",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "iceland",
		name: "Iceland",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "co-op",
		name: "Co-op",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "ms",
		name: "M&S",
		loyaltyCardName: null,
		kzpEik: null,
	},
	{
		country: "GB",
		slug: "lidl",
		name: "Lidl",
		loyaltyCardName: "Lidl Plus",
		kzpEik: null,
	},
	{
		country: "BG",
		slug: "kaufland",
		name: "Kaufland",
		loyaltyCardName: "Kaufland Card",
		kzpEik: "131129282",
	},
	{
		country: "BG",
		slug: "lidl",
		name: "Lidl",
		loyaltyCardName: "Lidl Plus",
		kzpEik: "131071587",
	},
	{
		country: "BG",
		slug: "billa",
		name: "Billa",
		loyaltyCardName: null,
		kzpEik: "130007884",
	},
	{
		country: "BG",
		slug: "fantastico",
		name: "Fantastico",
		loyaltyCardName: null,
		kzpEik: "206255903",
	},
	{
		country: "BG",
		slug: "t-market",
		name: "T Market",
		loyaltyCardName: null,
		kzpEik: "131324923",
	},
	{
		country: "BG",
		slug: "ebag",
		name: "eBag",
		loyaltyCardName: null,
		kzpEik: "204786976",
	},
];

export interface SeedSource {
	slug: string;
	country: "GB" | "BG";
	/** The Chain's slug in that Country; null for the gov file and receipts. */
	chain: string | null;
	kind: SourceKind;
	coverage: SourceCoverage;
	transport: SourceTransport;
	freshnessDays?: number;
	maxRequests?: number;
	requestDelayMs?: number;
	/** pg-boss cron in the Country's time zone; null: never scheduled. */
	schedule: string | null;
	retiredOn?: string;
	settings?: Record<string, unknown>;
}

/**
 * Glovo answers 429 after about 40 requests a minute: every Run from
 * 2026-12-27 to 2026-12-31 at 1 s a request stopped on request 41 or 42,
 * about 42 s in, having read 40 of Kaufland's 180 categories. 3 s keeps to 20
 * a minute, so a store's Run takes about 10 minutes, inside the 20 minutes
 * between the three stores, which share one address.
 */
const GLOVO_DELAY_MS = 3000;

/**
 * Every 001 Source (plan.md, research R4, R6, R7, R13). UK runs are spread
 * over the early morning, London time, so one Source runs at a time.
 */
export const seedSources: readonly SeedSource[] = [
	{
		slug: "asda-algolia",
		country: "GB",
		chain: "asda",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		schedule: "0 5 * * *",
		settings: {
			appId: "8I6WSKCCNV",
			index: "ASDA_PRODUCTS",
			zone: "EN",
			apiKey: "03e4272048dd17f771da37b57ff8a75e",
		},
	},
	{
		slug: "iceland-algolia",
		country: "GB",
		chain: "iceland",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		schedule: "10 5 * * *",
		settings: {
			appId: "FAWURXX413",
			index: "r1_iceuk_production__products__default",
			apiKey: "dd51afec328646fc6b538411032deeb0",
		},
	},
	{
		slug: "aldi-search",
		country: "GB",
		chain: "aldi",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		schedule: "20 5 * * *",
		settings: { servicePoint: "C091", limit: 60 },
	},
	{
		slug: "morrisons-ws",
		country: "GB",
		chain: "morrisons",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		schedule: "30 5 * * *",
	},
	{
		slug: "tesco-xapi",
		country: "GB",
		chain: "tesco",
		kind: "online",
		coverage: "partial",
		transport: "impersonate",
		schedule: "0 6 * * *",
	},
	{
		// Retired: Akamai answered 403 to every run since 2026-12-22; the row
		// keeps its Runs and Prices. sainsburys-cdp replaced it.
		slug: "sainsburys-api",
		country: "GB",
		chain: "sainsburys",
		kind: "online",
		coverage: "partial",
		transport: "impersonate",
		schedule: null,
		retiredOn: "2026-12-29",
	},
	{
		slug: "sainsburys-cdp",
		country: "GB",
		chain: "sainsburys",
		kind: "online",
		coverage: "partial",
		transport: "browser",
		schedule: "15 6 * * *",
	},
	{
		slug: "waitrose-content",
		country: "GB",
		chain: "waitrose",
		kind: "online",
		coverage: "partial",
		transport: "impersonate",
		schedule: "30 6 * * *",
	},
	{
		slug: "ms-plp",
		country: "GB",
		chain: "ms",
		kind: "online",
		coverage: "partial",
		transport: "impersonate",
		schedule: "45 6 * * *",
		settings: { storeId: "919" },
	},
	{
		slug: "lidl-gb",
		country: "GB",
		chain: "lidl",
		kind: "online",
		coverage: "partial",
		transport: "impersonate",
		schedule: "0 7 * * *",
		settings: { categoryId: "10068374" },
	},
	{
		slug: "lidl-gb-leaflet",
		country: "GB",
		chain: "lidl",
		kind: "leaflet",
		coverage: "partial",
		transport: "direct",
		schedule: "15 7 * * *",
	},
	{
		slug: "ocado-cdp",
		country: "GB",
		chain: "ocado",
		kind: "online",
		coverage: "partial",
		transport: "browser",
		schedule: "30 7 * * *",
	},
	{
		slug: "co-op",
		country: "GB",
		chain: "co-op",
		kind: "online",
		coverage: "partial",
		transport: "none",
		schedule: null,
	},
	{
		slug: "receipts-gb",
		country: "GB",
		chain: null,
		kind: "receipt",
		coverage: "partial",
		transport: "none",
		freshnessDays: 14,
		schedule: null,
	},
	{
		slug: "kzp-file",
		country: "BG",
		chain: null,
		kind: "in_store",
		coverage: "snapshot",
		transport: "direct",
		schedule: "0 8 * * *",
		retiredOn: "2027-08-09",
	},
	{
		slug: "lidl-bg-offers",
		country: "BG",
		chain: "lidl",
		kind: "leaflet",
		coverage: "partial",
		transport: "direct",
		schedule: "0 9 * * *",
	},
	{
		slug: "tmarket-online",
		country: "BG",
		chain: "t-market",
		kind: "online",
		coverage: "partial",
		// No route: the one probe of tmarketonline.bg on 2026-12-21 got a
		// Cloudflare 403 (docs/research/2026-12-21-live-probes.md).
		transport: "none",
		requestDelayMs: 3000,
		schedule: null,
	},
	{
		slug: "ebag",
		country: "BG",
		chain: "ebag",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		schedule: "30 10 * * *",
	},
	{
		slug: "glovo-kaufland",
		country: "BG",
		chain: "kaufland",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		requestDelayMs: GLOVO_DELAY_MS,
		schedule: "0 11 * * *",
	},
	{
		slug: "glovo-billa",
		country: "BG",
		chain: "billa",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		requestDelayMs: GLOVO_DELAY_MS,
		schedule: "20 11 * * *",
	},
	{
		slug: "glovo-fantastico",
		country: "BG",
		chain: "fantastico",
		kind: "online",
		coverage: "partial",
		transport: "direct",
		requestDelayMs: GLOVO_DELAY_MS,
		schedule: "40 11 * * *",
	},
	{
		slug: "receipts-bg",
		country: "BG",
		chain: null,
		kind: "receipt",
		coverage: "partial",
		transport: "none",
		freshnessDays: 14,
		schedule: null,
	},
];

/** Sofia (EKATTE 68134). */
export const seedWatchedSettlements: readonly string[] = ["68134"];
