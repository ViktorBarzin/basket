import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper, PHOTO, sendReceipt } from "./shoppers";

test("shopper.own-data: Shopper b gets 404 for Shopper a's Receipt page, tiles and Due list, and sees none of a's Receipts in the list", async ({
	browser,
}) => {
	const a = await newShopper(browser, "owner-a");
	const receiptId = await sendReceipt(a.page, PHOTO, "read-tesco.json");
	await call("/seed-due", {
		sub: a.sub,
		type: "semi-skimmed-milk-2-pints",
		daysAgo: [21, 14, 7],
		country: "GB",
	});
	const own = await a.page.request.get(`/api/receipts/${receiptId}/tiles/0`);
	expect(own.status()).toBe(200);
	expect(own.headers()["content-type"]).toContain("image/jpeg");

	const b = await newShopper(browser, "owner-b");
	await b.page.goto(`/receipts/${receiptId}`);
	await expect(b.page.getByTestId("receipt-not-found")).toBeVisible();
	const tile = await b.page.request.get(`/api/receipts/${receiptId}/tiles/0`);
	expect(tile.status()).toBe(404);
	await b.page.goto("/receipts");
	await expect(b.page.getByTestId("no-receipts")).toBeVisible();
	await b.page.goto("/due?country=GB");
	await expect(
		b.page.locator(
			'[data-testid="due-item"][data-type="semi-skimmed-milk-2-pints"]',
		),
	).toHaveCount(0);

	await a.page.goto("/due?country=GB");
	await expect(
		a.page.locator(
			'[data-testid="due-item"][data-type="semi-skimmed-milk-2-pints"]',
		),
	).toBeVisible();
});
