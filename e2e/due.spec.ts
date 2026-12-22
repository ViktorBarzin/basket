import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper } from "./shoppers";

const MILK = "semi-skimmed-milk-2-pints";
const BREAD = "white-bread-800g";

test.beforeAll(async () => {
	// UK milk gets current Prices; bread has none, so it is not compared.
	await call("/seed-prices");
});

function seed(
	sub: string,
	type: string,
	daysAgo: number[],
	country: "GB" | "BG" = "GB",
	amountMinor?: number,
) {
	return call("/seed-due", { sub, type, daysAgo, country, amountMinor });
}

const item = (slug: string) => `[data-testid="due-item"][data-type="${slug}"]`;

test("due.lists-due-types: due-items lists a seeded due type, and a type bought once is not on it", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "due");
	await seed(sub, MILK, [21, 14, 7]);
	await seed(sub, "whole-milk-2-pints", [5]);
	await page.goto("/due");
	await expect(page.getByTestId("due-items")).toBeVisible();
	await expect(page.locator(item(MILK))).toContainText(
		"semi-skimmed milk, 2 pints",
	);
	await expect(page.locator(item("whole-milk-2-pints"))).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("due.manual-edits-kept: an added and a removed item stay so after reload", async ({
	browser,
}) => {
	const { page, sub } = await newShopper(browser, "due");
	await seed(sub, MILK, [21, 14, 7]);
	await page.goto("/due?country=GB");
	await expect(page.locator(item(MILK))).toBeVisible();
	await page.locator(item(MILK)).getByTestId("due-remove").click();
	await expect(page.locator(item(MILK))).toHaveCount(0);

	await page.getByTestId("due-search").fill("free range eggs");
	await page.getByTestId("due-option").first().click();
	await page.getByTestId("due-quantity").fill("2");
	await page.getByTestId("due-add-button").click();
	const eggs = page.locator(item("free-range-eggs-6"));
	await expect(eggs).toContainText("added by you");
	await expect(eggs).toContainText("×2");

	await page.reload();
	await expect(page.locator(item(MILK))).toHaveCount(0);
	await expect(page.locator(item("free-range-eggs-6"))).toContainText("×2");
});

test("due.uncompared-items: the bakery bread item shows not-compared with its last price and Store", async ({
	browser,
}) => {
	const { page, sub } = await newShopper(browser, "due");
	await seed(sub, BREAD, [14, 7], "GB", 120);
	await seed(sub, MILK, [21, 14, 7]);
	await page.goto("/due?country=GB");
	const bread = page.locator(item(BREAD));
	await expect(bread.getByTestId("not-compared")).toHaveText("not compared");
	await expect(bread.getByTestId("last-paid")).toContainText(
		"last paid £1.20 at Shoreditch E2E",
	);
	// Milk has current Prices: compared, so no last price.
	await expect(page.locator(item(MILK))).toBeVisible();
	await expect(
		page.locator(item(MILK)).getByTestId("not-compared"),
	).toHaveCount(0);
});

test("due.country-of-trip: /due opens on Sofia and country-switch moves it to London", async ({
	browser,
}) => {
	const { page, sub } = await newShopper(browser, "due");
	await seed(sub, MILK, [21, 14, 7]);
	await seed(sub, "fresh-milk-3-1l", [9, 2], "BG");
	await page.goto("/due");
	const sw = page.getByTestId("country-switch");
	await expect(sw.locator('[data-country="BG"]')).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(page.locator(item(MILK))).toHaveCount(0);
	await sw.locator('[data-country="GB"]').click();
	await expect(page).toHaveURL(/\/due\?country=GB$/);
	await expect(page.locator(item(MILK))).toBeVisible();
	await page.reload();
	await expect(sw.locator('[data-country="GB"]')).toHaveAttribute(
		"aria-pressed",
		"true",
	);
});
