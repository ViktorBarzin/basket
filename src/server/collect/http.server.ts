/**
 * SourceHttp (contracts/source-adapter.md) over one transport per run:
 * `direct` (Bun fetch, through LONDON_PROXY_URL when the Source's egress is
 * `london`), `impersonate` (the curl_cffi sidecar, contracts/fetch-sidecar.md),
 * `browser` (a session the adapter opens on chrome-service) or the fixture
 * transport. The client sends one request at a time with the Source's delay,
 * never retries, counts every answer by status, stops at the first 401, 403
 * or 429 and keeps to `max_requests` (collect.one-attempt-per-run, research R12).
 */
import type { CollectRoutes } from "../env.server";
import type {
	HttpRequest,
	HttpResponse,
	SourceAdapter,
	SourceHttp,
} from "../sources/types.server";
import {
	BudgetExhausted,
	EgressUnavailable,
	RequestFailed,
	SourceBlocked,
	TransportUnavailable,
} from "./errors.server";
import { fixtureTransport } from "./fixture-transport.server";

/** One attempt at one request. Throws RequestFailed when no answer came. */
export type TransportFn = (
	req: HttpRequest,
	signal: AbortSignal,
) => Promise<HttpResponse>;

/** The statuses that stop a Source for the rest of its run. */
export const BLOCKING_STATUSES: ReadonlySet<number> = new Set([401, 403, 429]);

const DEFAULT_TIMEOUT_MS = 30_000;

export interface SourceHttpOptions {
	transport: TransportFn;
	maxRequests: number;
	requestDelayMs: number;
	signal?: AbortSignal;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
}

export interface SourceHttpStats {
	requests: number;
	/** `{"200": 180, "403": 1, "timeout": 1}`. */
	requestsByStatus: Record<string, number>;
	blocked: SourceBlocked | null;
}

export interface CountingSourceHttp extends SourceHttp {
	stats(): SourceHttpStats;
}

export function createSourceHttp(opts: SourceHttpOptions): CountingSourceHttp {
	const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
	const now = opts.now ?? (() => Date.now());
	const signal = opts.signal ?? new AbortController().signal;
	const byStatus: Record<string, number> = {};
	let requests = 0;
	let blocked: SourceBlocked | null = null;
	let lastSentAt: number | null = null;
	// One request at a time, even if an adapter fires several at once.
	let queue: Promise<unknown> = Promise.resolve();

	const count = (key: string) => {
		byStatus[key] = (byStatus[key] ?? 0) + 1;
	};

	async function send(req: HttpRequest): Promise<HttpResponse> {
		if (blocked) throw blocked;
		if (requests >= opts.maxRequests)
			throw new BudgetExhausted(opts.maxRequests);
		signal.throwIfAborted();
		if (lastSentAt !== null) {
			const wait = lastSentAt + opts.requestDelayMs - now();
			if (wait > 0) await sleep(wait);
		}
		requests += 1;
		lastSentAt = now();
		let response: HttpResponse;
		try {
			response = await opts.transport(req, signal);
		} catch (err) {
			if (err instanceof RequestFailed) count(err.reason);
			throw err;
		}
		count(String(response.status));
		if (BLOCKING_STATUSES.has(response.status)) {
			blocked = new SourceBlocked(response.status, req.url);
			throw blocked;
		}
		return response;
	}

	return {
		request(req) {
			const next = queue.then(
				() => send(req),
				() => send(req),
			);
			queue = next.catch(() => undefined);
			return next;
		},
		stats: () => ({ requests, requestsByStatus: { ...byStatus }, blocked }),
	};
}

/** Lower-case names; repeated Set-Cookie values joined with ", " as the sidecar does. */
function headersOf(headers: Headers): Record<string, string> {
	const out: Record<string, string> = {};
	headers.forEach((value, key) => {
		out[key] = value;
	});
	const cookies = headers.getSetCookie();
	if (cookies.length > 0) out["set-cookie"] = cookies.join(", ");
	return out;
}

function withCookies(req: HttpRequest): Record<string, string> {
	const headers = { ...(req.headers ?? {}) };
	if (req.cookies && Object.keys(req.cookies).length > 0)
		headers.cookie = Object.entries(req.cookies)
			.map(([k, v]) => `${k}=${v}`)
			.join("; ");
	return headers;
}

function failure(err: unknown): RequestFailed {
	const name = err instanceof Error ? err.name : "";
	const detail = err instanceof Error ? err.message : String(err);
	return new RequestFailed(
		name === "TimeoutError" || name === "AbortError" ? "timeout" : "network",
		detail,
	);
}

/** Bun fetch, through `proxy` when given (egress `london`). */
export function directTransport(
	opts: { proxy?: string | null; timeoutMs?: number } = {},
): TransportFn {
	return async (req, signal) => {
		try {
			const res = await fetch(req.url, {
				method: req.method ?? "GET",
				headers: withCookies(req),
				...(req.body !== undefined ? { body: req.body } : {}),
				redirect: "follow",
				signal: AbortSignal.any([
					signal,
					AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
				]),
				...(opts.proxy ? { proxy: opts.proxy } : {}),
			});
			const body = new Uint8Array(await res.arrayBuffer());
			return { status: res.status, body, headers: headersOf(res.headers) };
		} catch (err) {
			throw failure(err);
		}
	};
}

interface SidecarAnswer {
	status: number;
	headers: Record<string, string>;
	body_base64: string;
}

function isSidecarAnswer(value: unknown): value is SidecarAnswer {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.status === "number" &&
		typeof v.body_base64 === "string" &&
		typeof v.headers === "object" &&
		v.headers !== null
	);
}

/** POST /fetch on the curl_cffi sidecar (contracts/fetch-sidecar.md). */
export function sidecarTransport(opts: {
	baseUrl: string;
	egress: "direct" | "london";
	impersonate?: string;
	timeoutS?: number;
}): TransportFn {
	const timeoutS = opts.timeoutS ?? 30;
	return async (req, signal) => {
		let res: Response;
		try {
			res = await fetch(`${opts.baseUrl.replace(/\/+$/, "")}/fetch`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					url: req.url,
					method: req.method ?? "GET",
					headers: req.headers ?? {},
					body: req.body ?? null,
					cookies: req.cookies ?? {},
					impersonate: opts.impersonate ?? "chrome",
					egress: opts.egress,
					timeout_s: timeoutS,
				}),
				signal: AbortSignal.any([
					signal,
					AbortSignal.timeout((timeoutS + 5) * 1000),
				]),
			});
		} catch (err) {
			throw failure(err);
		}
		const text = await res.text();
		let json: unknown = null;
		try {
			json = JSON.parse(text);
		} catch {
			json = null;
		}
		if (res.status === 200 && isSidecarAnswer(json))
			return {
				status: json.status,
				headers: json.headers,
				body: Uint8Array.from(Buffer.from(json.body_base64, "base64")),
			};
		const error =
			typeof json === "object" && json !== null
				? (json as Record<string, unknown>).error
				: null;
		if (res.status === 503 && error === "egress_unavailable")
			throw new EgressUnavailable();
		if (res.status === 502 && (error === "timeout" || error === "network")) {
			const detail = (json as Record<string, unknown>).detail;
			throw new RequestFailed(error, typeof detail === "string" ? detail : "");
		}
		throw new RequestFailed(
			"network",
			`sidecar answered ${res.status}: ${text.slice(0, 200)}`,
		);
	};
}

export interface OpenedTransport {
	transport: TransportFn;
	close(): Promise<void>;
}

export type TransportMode =
	| { kind: "live" }
	| {
			kind: "fixtures";
			dir: string;
			forcedStatus?: number;
			/** A local ZIP that answers every request for a `.zip` URL (`--zip`). */
			zip?: string;
	  };

/**
 * The transport for one run of `source`. Live runs check the route first, so
 * a Source with no way out sends nothing: egress `london` with no
 * LONDON_PROXY_URL throws EgressUnavailable, an impersonate or browser
 * Source with no sidecar or CDP URL throws TransportUnavailable.
 */
export async function openTransport(opts: {
	source: { transport: string; egress: "direct" | "london" };
	adapter: SourceAdapter;
	routes: CollectRoutes;
	mode: TransportMode;
	signal: AbortSignal;
}): Promise<OpenedTransport> {
	const noop = async () => {};
	if (opts.mode.kind === "fixtures")
		return {
			transport: fixtureTransport({
				dir: opts.mode.dir,
				key: (req) => opts.adapter.fixtureKey(req),
				...(opts.mode.forcedStatus !== undefined
					? { forcedStatus: opts.mode.forcedStatus }
					: {}),
				...(opts.mode.zip !== undefined ? { zip: opts.mode.zip } : {}),
			}),
			close: noop,
		};
	const london = opts.source.egress === "london";
	if (london && opts.routes.londonProxyUrl === null)
		throw new EgressUnavailable();
	switch (opts.source.transport) {
		case "direct":
			return {
				transport: directTransport({
					proxy: london ? opts.routes.londonProxyUrl : null,
				}),
				close: noop,
			};
		case "impersonate":
			if (opts.routes.fetchSidecarUrl === null)
				throw new TransportUnavailable("impersonate");
			return {
				transport: sidecarTransport({
					baseUrl: opts.routes.fetchSidecarUrl,
					egress: london ? "london" : "direct",
				}),
				close: noop,
			};
		case "browser": {
			if (opts.routes.chromeCdpUrl === null || !opts.adapter.openBrowser)
				throw new TransportUnavailable("browser");
			if (london) throw new EgressUnavailable();
			const session = await opts.adapter.openBrowser(
				opts.routes.chromeCdpUrl,
				opts.signal,
			);
			return {
				transport: async (req) => {
					try {
						return await session.request(req);
					} catch (err) {
						if (err instanceof RequestFailed) throw err;
						throw failure(err);
					}
				},
				close: () => session.close(),
			};
		}
		default:
			throw new TransportUnavailable(opts.source.transport);
	}
}
