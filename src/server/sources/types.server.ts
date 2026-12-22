/**
 * The source adapter contract (specs/001-prices/contracts/source-adapter.md).
 * Every price source is one module under src/server/sources/<slug>/ that
 * exports a SourceAdapter and is listed in one group file under groups/.
 * The run engine (src/server/collect/run.server.ts) owns scheduling, the
 * request budget, the Run record and writing Prices; an adapter only turns
 * responses into Observations.
 */
import type { z } from "zod";

import type { ClaudeClient } from "../claude/client.server";
import type { PriceKind, SizeUnit } from "../db/schema.server";
import type { Db } from "../db.server";

/** How a Source's requests leave the worker. `none`: no route. */
export type Transport = "direct" | "impersonate" | "browser";

/** `source.egress`: where the Source's requests leave the homelab. */
export type Egress = "direct" | "london";

export type HttpMethod = "GET" | "POST" | "PUT";

export interface HttpRequest {
	url: string;
	method?: HttpMethod;
	headers?: Record<string, string>;
	body?: string;
	cookies?: Record<string, string>;
}

export interface HttpResponse {
	status: number;
	body: Uint8Array;
	headers: Record<string, string>;
}

export interface SourceHttp {
	/**
	 * One attempt. Throws SourceBlocked on 401, 403 or 429 and refuses every
	 * later call in this run; throws BudgetExhausted past `max_requests`.
	 * Never retries: a timeout or network error throws RequestFailed.
	 */
	request(req: HttpRequest): Promise<HttpResponse>;
}

/** One Product type a type-driven Source searches for. */
export interface ActiveType {
	id: string;
	slug: string;
	nameEn: string;
	nameBg: string;
	unit: SizeUnit;
	bandMin: number;
	bandMax: number;
	searchTermsEn: string[];
	searchTermsBg: string[];
}

/** A Store seen for the first time, for Sources that name Stores (gov file). */
export interface ObservedStore {
	name: string;
	settlementCode?: string;
	city: string;
	address?: string;
}

export interface Observation {
	product: {
		code: string;
		name: string;
		brand?: string;
		/** Size text such as "2.272L" or "4 pints"; the name is read when absent. */
		sizeText?: string;
		ean?: string;
		/**
		 * The photo address the Source gives (product.photo). The run engine
		 * keeps it only when `photoUrl` (src/lib/photo.ts) accepts it: https,
		 * at most 1,000 characters.
		 */
		imageUrl?: string;
		raw: unknown;
	};
	/** Null: the whole Chain; else `store.external_key`. */
	storeKey: string | null;
	/** Details of the Store named by `storeKey`, used the first time it is seen. */
	store?: ObservedStore;
	/** Gov file only: which Chain the row belongs to (the ЕИК). */
	chainKey?: string;
	/** Gov file only: the Chain's name, used the first time `chainKey` is seen. */
	chainName?: string;
	kind: PriceKind;
	amountMinor: number;
	/** ISO dates. */
	validFrom?: string;
	validTo?: string;
	mayIncludeCard?: boolean;
	/** fixed: the gov category, which Claude may not change. */
	typeHint?: { productTypeId: string; fixed: boolean };
}

export interface ArchivedObject {
	key: string;
	bytes: number;
	sha256: string;
}

/** The Bucket, for Sources that keep files (gov ZIPs, leaflet PDFs). */
export interface Archive {
	/** Writes `body` to `key` and records `key` as the Run's `archive_key`. */
	put(
		key: string,
		body: Uint8Array,
		contentType?: string,
	): Promise<ArchivedObject>;
	/** The object at `key`, or null when there is none. */
	get(key: string): Promise<Uint8Array | null>;
}

export interface CollectContext<Settings> {
	http: SourceHttp;
	settings: Settings;
	/** The day collected, ISO date in the Country's time zone. */
	forDate: string;
	activeTypes: ActiveType[];
	archive: Archive;
	signal: AbortSignal;
	/** Counts one item the adapter could not read; the run goes on. */
	skip(reason: string): void;
	/** The database, for Sources that keep a ledger of their own (the gov file). */
	db: Db;
	/** The Run being written. */
	runId: string;
	/** The Source's egress, for requests an adapter sends to the sidecar itself. */
	egress: Egress;
	/** claude-agent-service; in fixtures mode, the adapter's saved answers. */
	claude: ClaudeClient;
}

/** A browser session over chrome-service, opened once per run and always closed. */
export interface BrowserSession {
	request(req: HttpRequest): Promise<HttpResponse>;
	close(): Promise<void>;
}

export interface SourceAdapter<Settings = unknown> {
	slug: string;
	settings: z.ZodType<Settings>;
	transport: Transport;
	coverage: "snapshot" | "partial";
	/**
	 * Days between a day and its publication: a scheduled run with no
	 * `forDate` collects today minus this many days. The gov file publishes
	 * day D on day D+1, so kzp-file has 1. Default 0.
	 */
	lagDays?: number;
	/**
	 * The day the saved answers in fixtures/ belong to, for a Source whose
	 * answers name a day (the gov file's sample ZIP). A fixtures run with no
	 * `--date` collects this day instead of today.
	 */
	fixtureDate?: string;
	/** Yields observations; type-driven Sources search `activeTypes`. */
	collect(ctx: CollectContext<Settings>): AsyncIterable<Observation>;
	/**
	 * The fixture file (under the adapter's fixtures/) that answers `req`,
	 * or null for a request no fixture covers (the fixture transport then
	 * answers 404).
	 */
	fixtureKey(req: HttpRequest): string | null;
	/** Browser Sources: opens a page context on chrome-service at `cdpUrl`. */
	openBrowser?(cdpUrl: string, signal: AbortSignal): Promise<BrowserSession>;
}

/**
 * Types an adapter object, inferring Settings from its schema. The run
 * engine parses `source.settings` with `adapter.settings` before calling
 * `collect`, so the settings an adapter receives match its own schema.
 */
export function defineAdapter<Settings>(
	adapter: SourceAdapter<Settings>,
): SourceAdapter<Settings> {
	return adapter;
}
