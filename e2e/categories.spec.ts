import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, collectErrors, signedInPage } from "./fixtures";

const SHOPPER = `categories-shopper-${Date.now()}@example.com`;

test.beforeAll(async () => {
	await addUser(SHOPPER, [app.usersGroup]);
});

test("category.every-type-has-one: a Shopper moves a type on /categories and the type page shows the new Category", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/categories");
	const errors = collectErrors(page);
	const crumpets = () =>
		page.locator('[data-testid="category-type"][data-type="crumpets-6"]');
	await expect(crumpets()).toBeVisible();
	const from = await crumpets().getByTestId("move-category").inputValue();
	const to = from === "snacks-sweets" ? "bakery" : "snacks-sweets";
	const toName = to === "bakery" ? "Bakery" : "Snacks and sweets";

	// A second tab sees the move without a reload (shared data, topic null).
	const other = await page.context().newPage();
	await other.goto("/categories");
	const there = other.locator(
		`[data-testid="category-row"][data-category="${to}"] [data-type="crumpets-6"]`,
	);
	await expect(there).toHaveCount(0);

	await crumpets().getByTestId("move-category").selectOption(to);
	await expect(
		page.locator(
			`[data-testid="category-row"][data-category="${to}"] [data-type="crumpets-6"]`,
		),
	).toBeVisible();
	await expect(there).toBeVisible();

	await crumpets().getByRole("link").click();
	await expect(page.getByTestId("type-category")).toHaveText(toName);
	await page.getByTestId("change-category").click();
	await expect(page).toHaveURL(/\/categories#type-/);
	expect(errors).toEqual([]);
});
