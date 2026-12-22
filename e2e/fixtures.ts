import type { Browser, BrowserContext, Page } from "@playwright/test";

const control = `http://127.0.0.1:${process.env.E2E_CONTROL_PORT}`;

export async function call(
	path: string,
	body: Record<string, unknown> = {},
): Promise<unknown> {
	const res = await fetch(`${control}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok)
		throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
	return res.json();
}

export async function addUser(
	username: string,
	groups: string[],
): Promise<void> {
	await call("/user", { username, groups });
}

/** Errors a page logs; a server-only module in the client bundle shows up here. */
export function collectErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (err) => errors.push(err.message));
	page.on("console", (msg) => {
		if (msg.type() === "error") errors.push(msg.text());
	});
	return errors;
}

/**
 * The host of the e2e Products' photos (product.photo). Browsers answer it
 * locally with a 1 x 1 PNG, so no test reaches the internet.
 */
export const E2E_PHOTO_HOST = "https://photos.basket.test";

const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
	"base64",
);

export async function servePhotos(context: BrowserContext): Promise<void> {
	await context.route(`${E2E_PHOTO_HOST}/**`, (route) =>
		route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
	);
}

/** A fresh browser context signed in as `username` through the mock provider. */
export async function signedInPage(
	browser: Browser,
	username: string,
	path = "/",
): Promise<Page> {
	const context = await browser.newContext();
	await servePhotos(context);
	const page = await context.newPage();
	await call("/login-as", { username });
	await page.goto(`/api/auth/start?return=${encodeURIComponent(path)}`);
	return page;
}
