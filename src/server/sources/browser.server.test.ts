/**
 * The page browser against a real Chromium and a local page that behaves
 * like Ocado's AWS WAF challenge: the first load sets the `aws-waf-token`
 * cookie from a script and reloads the page, and the reloaded page carries
 * the CSRF token. Needs the Chromium that `bun run test:e2e` installs.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Browser, chromium } from "playwright-core";
import { connectPage } from "./browser.server";
import { openOcadoSession } from "./ocado-cdp/index.server";

// As on ocado.com (probe 2027-01-01): the challenge page sets the cookie
// and reloads, and the reloaded page answers late. The session polls the
// page densely, so one read meets the reload as it replaces the page.
const CHALLENGE = `<html><body>challenge<script>
setTimeout(() => {
	document.cookie = "aws-waf-token=t; path=/";
	location.reload();
}, 100);
</script></body></html>`;
const CLEARED = `<html><body><script>window.s={"session":{"csrf":{"token":"tok-9"}}}</script></body></html>`;

let browser: Browser | null = null;
let cdpUrl = "";
let server: ReturnType<typeof Bun.serve> | null = null;

beforeAll(async () => {
	const port = 9200 + Math.floor(Math.random() * 500);
	browser = await chromium.launch({
		args: [`--remote-debugging-port=${port}`],
	});
	cdpUrl = `http://127.0.0.1:${port}`;
	server = Bun.serve({
		port: 0,
		async fetch(req) {
			const url = new URL(req.url);
			if (url.pathname === "/echo")
				return Response.json({ csrf: req.headers.get("x-csrf-token") });
			const cleared = (req.headers.get("cookie") ?? "").includes(
				"aws-waf-token=",
			);
			if (cleared) await Bun.sleep(400);
			return new Response(cleared ? CLEARED : CHALLENGE, {
				headers: { "content-type": "text/html" },
			});
		},
	});
});

afterAll(async () => {
	server?.stop(true);
	await browser?.close();
});

describe("connectPage", () => {
	test("reads the CSRF token from a page the WAF script reloads", async () => {
		if (!server) throw new Error("no server");
		const origin = `http://127.0.0.1:${server.port}`;
		const driver = await connectPage(cdpUrl, { allowHosts: /^127\.0\.0\.1$/ });
		const session = await openOcadoSession(
			driver,
			{ clearTimeoutMs: 10_000, csrfGraceMs: 5_000, pollMs: 1 },
			`${origin}/`,
		);
		try {
			const res = await session.request({ url: `${origin}/echo` });
			expect(JSON.parse(new TextDecoder().decode(res.body))).toEqual({
				csrf: "tok-9",
			});
		} finally {
			await session.close();
		}
	}, 30_000);
});
