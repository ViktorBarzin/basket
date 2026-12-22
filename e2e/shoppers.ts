import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page } from "@playwright/test";

import { app } from "../src/app.config";
import { call, collectErrors, signedInPage } from "./fixtures";

export const PHOTO = fileURLToPath(
	new URL("./fixtures/tesco-receipt.jpg", import.meta.url),
);
export const LONG_PHOTO = fileURLToPath(
	new URL("./fixtures/long-receipt.jpg", import.meta.url),
);
export const RECEIPT_URL = /\/receipts\/([0-9a-f-]{36})$/;

let count = 0;

/**
 * A new member per test, signed in on a phone-sized page. Receipts, Due
 * lists and Trips are per Shopper, so tests never see each other's data.
 * A worker that restarts runs again with new names: the mock provider gives
 * a re-added name a new sub.
 */
export async function newShopper(
	browser: Browser,
	prefix: string,
	path = "/",
): Promise<{ page: Page; errors: string[]; sub: string; username: string }> {
	count += 1;
	const username = `${prefix}-${Date.now()}-${count}@example.com`;
	const { uid } = (await call("/user", {
		username,
		groups: [app.usersGroup],
	})) as { uid: string };
	const page = await signedInPage(browser, username, path);
	await page.setViewportSize({ width: 390, height: 844 });
	return { page, errors: collectErrors(page), sub: uid, username };
}

/** Uploads one photo, presses Read, and waits for the lines; answers the Receipt id. */
export async function sendReceipt(
	page: Page,
	photo: string,
	readFixture: string,
): Promise<string> {
	await call("/receipt-fixture", { name: readFixture });
	await page.goto("/receipts/new");
	await page.getByTestId("photo-choose").setInputFiles(photo);
	const tiles = page.getByTestId("tile");
	await expect(tiles.first()).toBeVisible();
	await expect(
		page.locator('[data-testid="tile"]:not([data-state="done"])'),
	).toHaveCount(0);
	await page.getByTestId("read-receipt").click();
	await page.waitForURL(RECEIPT_URL);
	await expect(page.getByTestId("receipt-lines")).toBeVisible({
		timeout: 15_000,
	});
	return RECEIPT_URL.exec(page.url())?.[1] ?? "";
}
