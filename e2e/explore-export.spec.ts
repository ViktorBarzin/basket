import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { parse } from "csv-parse/sync";

import { app } from "../src/app.config";
import { exploreHref } from "../src/lib/explore-url";
import { type ViewInput, ViewSchema } from "../src/lib/view";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

const SHOPPER = `export-shopper-${Date.now()}@example.com`;

test.beforeAll(async () => {
	await call("/seed-explore");
	await addUser(SHOPPER, [app.usersGroup]);
});

function explorePath(view: ViewInput): string {
	return exploreHref("", ViewSchema.parse(view));
}

test("explore.export: the downloaded file's rows equal the table's rows", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({
			show: "prices",
			countries: ["GB"],
			categories: ["dairy-eggs"],
		}),
	);
	const errors = collectErrors(page);
	await expect(page.getByTestId("explore-row").first()).toBeVisible();
	await expect(page.getByTestId("next-page")).toHaveCount(0);
	const ids = await page
		.getByTestId("explore-row")
		.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-price-id")));
	const names = await page.getByTestId("row-product").allInnerTexts();

	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.getByTestId("export-csv").click(),
	]);
	expect(download.suggestedFilename()).toMatch(
		/^basket-prices-\d{4}-\d{2}-\d{2}\.csv$/,
	);
	const text = await readFile(await download.path(), "utf8");
	const records = parse(text, { columns: true }) as Record<string, string>[];
	expect(records.map((r) => r.priceId)).toEqual(ids);
	expect(records.map((r) => r.productName)).toEqual(names);
	expect(errors).toEqual([]);
});

test("explore.export: a Groups view exports its groups", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({ show: "groups", countries: ["GB"], groupBy: ["chain"] }),
	);
	await expect(page.getByTestId("group-row").first()).toBeVisible();
	const chains = await page
		.getByTestId("group-row")
		.locator('[data-field="chain"]')
		.allTextContents();
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.getByTestId("export-csv").click(),
	]);
	const records = parse(await readFile(await download.path(), "utf8"), {
		columns: true,
	}) as Record<string, string>[];
	expect(records.map((r) => r.chain)).toEqual(chains);
});

test("explore.product-type-page: the type page ranks Products and shows the history chart", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		"/types?country=GB&q=semi-skimmed",
	);
	const errors = collectErrors(page);
	await page
		.getByTestId("search-results")
		.getByTestId("type-result")
		.filter({ hasText: "semi-skimmed milk, 2 pints" })
		.click();
	const rows = page.getByTestId("type-row");
	await expect(rows.first()).toBeVisible();
	const prices = (await page.getByTestId("unit-price").allInnerTexts()).map(
		(s) => Number(s.replace(/[^0-9.]/g, "")),
	);
	expect(prices).toEqual([...prices].sort((a, b) => a - b));
	await expect(page.getByTestId("type-category")).toHaveText("Dairy and eggs");
	const chart = page.getByTestId("type-history-chart");
	await expect(chart).toBeVisible();
	expect(await chart.locator("path").count()).toBeGreaterThan(1);
	await expect(chart.getByTestId("history-legend").first()).toBeVisible();
	await page.getByTestId("type-explore").click();
	await expect(page).toHaveURL(/\/explore\?.*types=/);
	await expect(page.getByTestId("explore-row").first()).toBeVisible();
	expect(errors).toEqual([]);
});

test("explore.search: /types finds a type by its Bulgarian and English name", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/types?country=BG");
	const search = page.getByRole("searchbox", { name: "Search Product types" });
	// Capitals, which the C locale would not lower-case.
	await search.fill("ПРЯСНО МЛЯКО");
	const results = page.getByTestId("search-results");
	await expect(results.getByTestId("type-result").first()).toHaveText(
		"fresh milk 3%, 1 L",
	);
	await expect(results).toContainText("Прясно мляко от 2 % до 3.6 % 1 л");
	await expect(results.getByTestId("product-result").first()).toBeVisible();

	await search.fill("fresh milk");
	await expect(results.getByTestId("type-result").first()).toHaveText(
		"fresh milk 3%, 1 L",
	);
	await results.getByTestId("type-result").first().click();
	await expect(page).toHaveURL(/\/types\/[0-9a-f-]{36}\?country=BG/);
});
