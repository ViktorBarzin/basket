/**
 * One page on chrome-service (CHROME_CDP_URL) for the browser Sources
 * (ocado-cdp, sainsburys-cdp), over playwright-core's
 * `connectOverCDP`. chrome-service is one browser shared with other apps, so
 * the page lives in a fresh context of its own, never the browser's default
 * context, and closing it closes that context and disconnects without
 * stopping the browser. Images, fonts, media and every host outside
 * `allowHosts` are refused, so a run loads only what the shop needs.
 */
import {
	type Browser,
	type BrowserContext,
	chromium,
	type Page,
} from "playwright-core";

import { RequestFailed } from "../collect/errors.server";
import type { HttpRequest, HttpResponse } from "./types.server";

/** The steps a browser Source takes on its page. */
export interface PageDriver {
	/** Loads `url`; the status of the first answer to the document, or null. */
	goto(url: string, timeoutMs: number): Promise<number | null>;
	/**
	 * Loads `url` and waits for the page's load event, so the next step never
	 * meets a page still navigating. The answer is the document as the server
	 * sent it (after redirects), not the DOM the page's scripts made of it.
	 */
	load(url: string, timeoutMs: number): Promise<HttpResponse>;
	/** The status of the latest answer to the page's document, or null. */
	documentStatus(): number | null;
	/** Names of the cookies the context holds now. */
	cookieNames(): Promise<string[]>;
	/**
	 * The page's HTML now, or null while a navigation is replacing the page
	 * (a challenge script that reloads it, as Ocado's AWS WAF does once it
	 * sets its cookie). Ask again on the next poll.
	 */
	html(): Promise<string | null>;
	/**
	 * One fetch from inside the page, with the page's cookies. `req.cookies`
	 * is not sent: the browser keeps its own.
	 */
	fetch(req: HttpRequest): Promise<HttpResponse>;
	wait(ms: number): Promise<void>;
	/** Closes the context and disconnects; the shared browser keeps running. */
	close(): Promise<void>;
}

export type ConnectPage = (
	cdpUrl: string,
	opts: { allowHosts: RegExp },
) => Promise<PageDriver>;

/** playwright-core's message when `page.content()` meets a navigation. */
const NAVIGATING = /page is navigating and changing the content/;
const REFUSED_TYPES: ReadonlySet<string> = new Set(["image", "font", "media"]);
const CONNECT_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 30_000;

interface PageAnswer {
	status: number;
	headers: Record<string, string>;
	bodyBase64: string;
}

function driverFor(
	browser: Browser,
	context: BrowserContext,
	page: Page,
): PageDriver {
	let lastStatus: number | null = null;
	page.on("response", (res) => {
		if (res.request().isNavigationRequest() && res.frame() === page.mainFrame())
			lastStatus = res.status();
	});
	return {
		async goto(url, timeoutMs) {
			const res = await page.goto(url, {
				waitUntil: "domcontentloaded",
				timeout: timeoutMs,
			});
			return res?.status() ?? null;
		},
		async load(url, timeoutMs) {
			const res = await page.goto(url, {
				waitUntil: "load",
				timeout: timeoutMs,
			});
			if (res === null)
				throw new RequestFailed("network", `no answer to the document ${url}`);
			return {
				status: res.status(),
				headers: res.headers(),
				body: new Uint8Array(await res.body()),
			};
		},
		documentStatus: () => lastStatus,
		async cookieNames() {
			return (await context.cookies()).map((c) => c.name);
		},
		async html() {
			try {
				return await page.content();
			} catch (err) {
				if (err instanceof Error && NAVIGATING.test(err.message)) return null;
				throw err;
			}
		},
		async fetch(req) {
			let answer: PageAnswer;
			try {
				answer = await page.evaluate(
					async (r): Promise<PageAnswer> => {
						const res = await fetch(r.url, {
							method: r.method,
							headers: r.headers,
							...(r.body !== null ? { body: r.body } : {}),
							credentials: "include",
							signal: AbortSignal.timeout(r.timeoutMs),
						});
						const bytes = new Uint8Array(await res.arrayBuffer());
						let binary = "";
						for (let i = 0; i < bytes.length; i += 0x8000)
							binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
						const headers: Record<string, string> = {};
						res.headers.forEach((value, key) => {
							headers[key] = value;
						});
						return { status: res.status, headers, bodyBase64: btoa(binary) };
					},
					{
						url: req.url,
						method: req.method ?? "GET",
						headers: req.headers ?? {},
						body: req.body ?? null,
						timeoutMs: FETCH_TIMEOUT_MS,
					},
				);
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				throw new RequestFailed(
					/TimeoutError|timed out/i.test(detail) ? "timeout" : "network",
					detail,
				);
			}
			return {
				status: answer.status,
				headers: answer.headers,
				body: Uint8Array.from(Buffer.from(answer.bodyBase64, "base64")),
			};
		},
		wait: (ms) => page.waitForTimeout(ms),
		async close() {
			try {
				await context.close();
			} finally {
				await browser.close();
			}
		},
	};
}

/** Opens a fresh context and one page on chrome-service at `cdpUrl`. */
export const connectPage: ConnectPage = async (cdpUrl, { allowHosts }) => {
	const browser = await chromium.connectOverCDP(cdpUrl, {
		timeout: CONNECT_TIMEOUT_MS,
	});
	try {
		const context = await browser.newContext({
			locale: "en-GB",
			timezoneId: "Europe/London",
		});
		await context.route("**/*", (route) => {
			const req = route.request();
			if (
				REFUSED_TYPES.has(req.resourceType()) ||
				!allowHosts.test(new URL(req.url()).hostname)
			)
				return route.abort();
			return route.continue();
		});
		const page = await context.newPage();
		return driverFor(browser, context, page);
	} catch (err) {
		await browser.close().catch(() => undefined);
		throw err;
	}
};
