import { expect, type Page, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper } from "./shoppers";

interface Seed {
	stores: {
		A: string;
		B: string;
		C: string;
		sofiaKaufland: string;
		sofiaLidl: string;
	};
}

function seed(sub: string): Promise<Seed> {
	return call("/seed-split", { sub }) as Promise<Seed>;
}

async function pickLondon(page: Page, storeId: string, text: string) {
	await page.getByTestId("pick-search").fill(text);
	await page
		.locator(`[data-testid="store-option"][data-store="${storeId}"]`)
		.click();
	await expect(
		page.locator(`[data-testid="my-store"][data-store="${storeId}"]`),
	).toBeVisible();
}

test("stores.pick-per-country: a Shopper picks three London Stores and they show as my-store", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "stores");
	const { stores } = await seed(sub);
	await page.goto("/stores?country=GB");
	await expect(page.getByTestId("my-stores-empty")).toBeVisible();
	await pickLondon(page, stores.A, "Shoreditch");
	await pickLondon(page, stores.B, "Hackney Road");
	await pickLondon(page, stores.C, "Dalston");
	await expect(page.getByTestId("my-store")).toHaveCount(3);
	await page.reload();
	await expect(page.getByTestId("my-store")).toHaveCount(3);
	// Removing one leaves the other two.
	await page
		.locator(`[data-testid="my-store"][data-store="${stores.B}"]`)
		.getByTestId("my-store-remove")
		.click();
	await expect(page.getByTestId("my-store")).toHaveCount(2);
	expect(errors).toEqual([]);
});

test("stores.pick-per-country: a Sofia Store is picked by settlement, Chain and Store", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "stores");
	const { stores } = await seed(sub);
	await page.goto("/stores?country=BG");
	await page.getByTestId("pick-settlement").selectOption("68134");
	await page.getByTestId("pick-chain").selectOption({ label: "Kaufland" });
	await page
		.locator(
			`[data-testid="store-option"][data-store="${stores.sofiaKaufland}"]`,
		)
		.click();
	await expect(page.getByTestId("my-store")).toHaveCount(1);
	await expect(page.getByTestId("my-store")).toContainText(
		"Kaufland Sofia Mladost E2E",
	);
	// The London list stays its own.
	await page.goto("/stores?country=GB");
	await expect(page.getByTestId("my-stores-empty")).toBeVisible();
	expect(errors).toEqual([]);
});

test("stores.pick-per-country: a UK Store is added by Chain, name and address", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "stores");
	await seed(sub);
	await page.goto("/stores?country=GB");
	await page.getByTestId("new-store-open").click();
	await page.getByTestId("new-store-chain").selectOption({ label: "Waitrose" });
	await page.getByTestId("new-store-name").fill("Waitrose Angel E2E");
	await page.getByTestId("new-store-address").fill("Upper Street, N1");
	await page.getByTestId("new-store-add").click();
	await expect(page.getByTestId("my-store")).toContainText(
		"Waitrose Angel E2E",
	);
	expect(errors).toEqual([]);
});

test("stores.loyalty-cards: the Clubcard toggle stays on after reload", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "stores");
	await seed(sub);
	await page.goto("/stores?country=GB");
	const clubcard = page.locator(
		'[data-testid="loyalty-card"][data-chain="Tesco"]',
	);
	await expect(clubcard).toHaveAttribute("aria-checked", "false");
	await clubcard.click();
	await expect(clubcard).toHaveAttribute("aria-checked", "true");
	await page.reload();
	await expect(clubcard).toHaveAttribute("aria-checked", "true");
	// Aldi has no Loyalty card, so it has no switch.
	await expect(
		page.locator('[data-testid="loyalty-card"][data-chain="Aldi"]'),
	).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("split.max-stores-setting: N is saved", async ({ browser }) => {
	const { page, errors } = await newShopper(browser, "stores");
	await page.goto("/stores?country=GB");
	const n = (k: number) =>
		page.getByTestId("max-stores").locator(`[data-n="${k}"]`);
	await expect(n(2)).toHaveAttribute("aria-pressed", "true");
	await n(3).click();
	await expect(n(3)).toHaveAttribute("aria-pressed", "true");
	await page.reload();
	await expect(n(3)).toHaveAttribute("aria-pressed", "true");
	await expect(n(2)).toHaveAttribute("aria-pressed", "false");
	expect(errors).toEqual([]);
});

test("split.min-saving-setting: the London Minimum saving is saved", async ({
	browser,
}) => {
	const { page, errors } = await newShopper(browser, "stores");
	await page.goto("/stores?country=GB");
	await expect(page.getByTestId("min-saving")).toHaveValue("5.00");
	await page.getByTestId("min-saving").fill("7.50");
	await page.getByTestId("min-saving-save").click();
	await expect(page.getByText("(£7.50)")).toBeVisible();
	await page.reload();
	await expect(page.getByTestId("min-saving")).toHaveValue("7.50");
	// Sofia keeps its own default.
	await page.goto("/stores?country=BG");
	await expect(page.getByTestId("min-saving")).toHaveValue("5.00");
	expect(errors).toEqual([]);
});
