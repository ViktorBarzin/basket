/**
 * SourceHttp against a local Bun HTTP server: one attempt per request, the
 * stop at the first 401, 403 or 429, counting, pacing, the budget, and the
 * routes (London egress, sidecar, browser).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import { z } from "zod";

import type { SourceAdapter } from "../sources/types.server";
import {
	BudgetExhausted,
	EgressUnavailable,
	RequestFailed,
	SourceBlocked,
	TransportUnavailable,
} from "./errors.server";
import { fixtureTransport } from "./fixture-transport.server";
import {
	createSourceHttp,
	directTransport,
	openTransport,
	sidecarTransport,
} from "./http.server";

let upstream: Server<undefined>;
const hits: string[] = [];

beforeAll(() => {
	upstream = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			hits.push(url.pathname);
			const status = Number(url.searchParams.get("status") ?? "200");
			if (url.pathname === "/slow") await Bun.sleep(500);
			if (url.pathname === "/cookie")
				return new Response(req.headers.get("cookie") ?? "");
			if (url.pathname === "/two-cookies") {
				const headers = new Headers();
				headers.append("set-cookie", "a=1; Path=/");
				headers.append("set-cookie", "b=2; Path=/");
				return new Response("ok", { headers });
			}
			return new Response(`answer ${status}`, { status });
		},
	});
});

afterAll(() => upstream.stop(true));

const at = (path: string) => `http://127.0.0.1:${upstream.port}${path}`;

function client(
	overrides: Partial<Parameters<typeof createSourceHttp>[0]> = {},
) {
	return createSourceHttp({
		transport: directTransport({ timeoutMs: 2_000 }),
		maxRequests: 100,
		requestDelayMs: 0,
		...overrides,
	});
}

describe("SourceHttp", () => {
	test.each([
		401, 403, 429,
	])("collect.one-attempt-per-run: a %p throws SourceBlocked and later calls send nothing", async (status) => {
		hits.length = 0;
		const http = client();
		expect((await http.request({ url: at("/a") })).status).toBe(200);
		const blocked = await http
			.request({ url: at(`/b?status=${status}`) })
			.catch((err: unknown) => err);
		expect(blocked).toBeInstanceOf(SourceBlocked);
		expect((blocked as SourceBlocked).status).toBe(status);
		const refused = await http
			.request({ url: at("/c") })
			.catch((err: unknown) => err);
		expect(refused).toBeInstanceOf(SourceBlocked);
		expect(hits).toEqual(["/a", "/b"]);
		expect(http.stats()).toMatchObject({
			requests: 2,
			requestsByStatus: { "200": 1, [String(status)]: 1 },
		});
	});

	test("collect.one-attempt-per-run: a timeout is counted and not retried", async () => {
		hits.length = 0;
		const http = client({ transport: directTransport({ timeoutMs: 100 }) });
		const err = await http
			.request({ url: at("/slow") })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(RequestFailed);
		expect((err as RequestFailed).reason).toBe("timeout");
		await Bun.sleep(600);
		expect(hits).toEqual(["/slow"]);
		expect(http.stats().requestsByStatus).toEqual({ timeout: 1 });
	});

	test("collect.one-attempt-per-run: a network error is counted and not retried", async () => {
		const http = client();
		const err = await http
			.request({ url: "http://127.0.0.1:1/refused" })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(RequestFailed);
		expect((err as RequestFailed).reason).toBe("network");
		expect(http.stats()).toMatchObject({
			requests: 1,
			requestsByStatus: { network: 1 },
		});
	});

	test("other statuses are answers, counted by status", async () => {
		const http = client();
		expect((await http.request({ url: at("/x?status=404") })).status).toBe(404);
		expect((await http.request({ url: at("/x?status=500") })).status).toBe(500);
		expect(http.stats().requestsByStatus).toEqual({ "404": 1, "500": 1 });
	});

	test("the per-source delay is kept between requests", async () => {
		const waits: number[] = [];
		let clock = 1_000;
		const http = client({
			requestDelayMs: 3_000,
			now: () => clock,
			sleep: async (ms) => {
				waits.push(ms);
				clock += ms;
			},
		});
		await http.request({ url: at("/1") });
		clock += 1_000;
		await http.request({ url: at("/2") });
		await http.request({ url: at("/3") });
		expect(waits).toEqual([2_000, 3_000]);
	});

	test("max_requests ends the run with BudgetExhausted", async () => {
		hits.length = 0;
		const http = client({ maxRequests: 2 });
		await http.request({ url: at("/1") });
		await http.request({ url: at("/2") });
		const err = await http.request({ url: at("/3") }).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(BudgetExhausted);
		expect(hits).toEqual(["/1", "/2"]);
	});

	test("cookies are sent as a Cookie header", async () => {
		const http = client();
		const res = await http.request({
			url: at("/cookie"),
			cookies: { MS_FOOD_STORE: "919" },
		});
		expect(new TextDecoder().decode(res.body)).toBe("MS_FOOD_STORE=919");
	});

	test("a direct answer keeps every Set-Cookie header, joined as the sidecar joins them", async () => {
		const http = client();
		const res = await http.request({ url: at("/two-cookies") });
		expect(res.headers["set-cookie"]).toBe("a=1; Path=/, b=2; Path=/");
	});
});

const adapter: SourceAdapter<Record<string, never>> = {
	slug: "fake",
	settings: z.object({}).strict(),
	transport: "direct",
	coverage: "partial",
	async *collect() {},
	fixtureKey: (req) =>
		new URL(req.url).pathname === "/known" ? "a.json" : null,
};

const noRoutes = {
	fetchSidecarUrl: null,
	chromeCdpUrl: null,
	londonProxyUrl: null,
};

describe("routes", () => {
	const signal = new AbortController().signal;

	test("collect.london-fallback: egress london with no LONDON_PROXY_URL sends no request", async () => {
		for (const transport of ["direct", "impersonate", "browser"])
			await expect(
				openTransport({
					source: { transport, egress: "london" },
					adapter,
					routes: noRoutes,
					mode: { kind: "live" },
					signal,
				}),
			).rejects.toBeInstanceOf(EgressUnavailable);
	});

	test("collect.london-fallback: with LONDON_PROXY_URL a direct request goes through the proxy", async () => {
		const seen: string[] = [];
		const proxy = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(req) {
				seen.push(req.url);
				return new Response("via proxy");
			},
		});
		try {
			hits.length = 0;
			const opened = await openTransport({
				source: { transport: "direct", egress: "london" },
				adapter,
				routes: {
					...noRoutes,
					londonProxyUrl: `http://127.0.0.1:${proxy.port}`,
				},
				mode: { kind: "live" },
				signal,
			});
			const res = await opened.transport({ url: at("/through") }, signal);
			expect(new TextDecoder().decode(res.body)).toBe("via proxy");
			expect(seen).toHaveLength(1);
			expect(seen[0]).toContain("/through");
			expect(hits).toEqual([]);
		} finally {
			proxy.stop(true);
		}
	});

	test("collect.london-fallback: a sidecar request carries egress london", async () => {
		const bodies: unknown[] = [];
		const sidecar = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			async fetch(req) {
				bodies.push(await req.json());
				return Response.json({
					status: 200,
					headers: { "content-type": "application/json" },
					body_base64: Buffer.from('{"ok":true}').toString("base64"),
					final_url: "https://example.test/",
					elapsed_ms: 5,
				});
			},
		});
		try {
			const opened = await openTransport({
				source: { transport: "impersonate", egress: "london" },
				adapter,
				routes: {
					fetchSidecarUrl: `http://127.0.0.1:${sidecar.port}`,
					chromeCdpUrl: null,
					londonProxyUrl: "http://proxy.test:3128",
				},
				mode: { kind: "live" },
				signal,
			});
			const res = await opened.transport(
				{
					url: "https://example.test/api",
					headers: { accept: "application/json" },
					cookies: { a: "b" },
				},
				signal,
			);
			expect(res.status).toBe(200);
			expect(new TextDecoder().decode(res.body)).toBe('{"ok":true}');
			expect(bodies[0]).toMatchObject({
				url: "https://example.test/api",
				method: "GET",
				headers: { accept: "application/json" },
				cookies: { a: "b" },
				egress: "london",
				impersonate: "chrome",
			});
		} finally {
			sidecar.stop(true);
		}
	});

	test("an impersonate or browser Source with no sidecar or CDP URL is transport_unavailable", async () => {
		for (const transport of ["impersonate", "browser", "none"])
			await expect(
				openTransport({
					source: { transport, egress: "direct" },
					adapter,
					routes: noRoutes,
					mode: { kind: "live" },
					signal,
				}),
			).rejects.toBeInstanceOf(TransportUnavailable);
	});

	test("the sidecar's 502 is a timeout or network failure, and its upstream 403 still blocks", async () => {
		let answer: Response = new Response();
		const sidecar = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: () => answer.clone(),
		});
		try {
			const transport = sidecarTransport({
				baseUrl: `http://127.0.0.1:${sidecar.port}`,
				egress: "direct",
			});
			answer = Response.json(
				{ error: "timeout", detail: "30 s" },
				{ status: 502 },
			);
			const http = client({ transport });
			const err = await http
				.request({ url: "https://x.test/" })
				.catch((e: unknown) => e);
			expect((err as RequestFailed).reason).toBe("timeout");
			answer = Response.json({
				status: 403,
				headers: {},
				body_base64: "",
				final_url: "https://x.test/",
				elapsed_ms: 1,
			});
			const blocked = await http
				.request({ url: "https://x.test/" })
				.catch((e: unknown) => e);
			expect(blocked).toBeInstanceOf(SourceBlocked);
			expect(http.stats().requestsByStatus).toEqual({
				timeout: 1,
				"403": 1,
			});
		} finally {
			sidecar.stop(true);
		}
	});
});

describe("fixture transport", () => {
	let dir: string;
	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), "basket-fixtures-"));
		await writeFile(join(dir, "a.json"), '{"items":[]}');
	});
	afterAll(() => rm(dir, { recursive: true }));

	test("maps a request to its file and answers 404 for an unknown one", async () => {
		const transport = fixtureTransport({ dir, key: adapter.fixtureKey });
		const signal = new AbortController().signal;
		const known = await transport({ url: "https://x.test/known" }, signal);
		expect(known.status).toBe(200);
		expect(known.headers["content-type"]).toBe("application/json");
		expect(new TextDecoder().decode(known.body)).toBe('{"items":[]}');
		expect(
			(await transport({ url: "https://x.test/other" }, signal)).status,
		).toBe(404);
	});

	test("a forced status answers every request with it", async () => {
		const transport = fixtureTransport({
			dir,
			key: adapter.fixtureKey,
			forcedStatus: 403,
		});
		const http = client({ transport });
		const err = await http
			.request({ url: "https://x.test/known" })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SourceBlocked);
	});

	test("a key outside the folder is refused", async () => {
		const transport = fixtureTransport({ dir, key: () => "../../etc/passwd" });
		const res = await transport(
			{ url: "https://x.test/" },
			new AbortController().signal,
		);
		expect(res.status).toBe(404);
	});
});
