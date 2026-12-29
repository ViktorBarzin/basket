import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

// A worker that restarts after a failure runs beforeAll again: new names,
// since the mock provider gives a re-added name a new sub.
const SHOPPER = `index-shopper-${Date.now()}@example.com`;
const CARD_HOLDER = `index-clubcard-${Date.now()}@example.com`;

test.beforeAll(async () => {
	await call("/seed-explore");
	await addUser(SHOPPER, [app.usersGroup]);
	const { uid } = (await call("/user", {
		username: CARD_HOLDER,
		groups: [app.usersGroup],
	})) as { uid: string };
	await call("/hold-card", { sub: uid, chain: "gb-tesco" });
});

function cell(page: Page, category: string, chain: string) {
	return page.locator(
		`[data-testid="index-cell"][data-category="${category}"][data-chain="${chain}"]`,
	);
}

test("index.per-chain-per-category: the grid shows Categories by Chains with one cheapest badge per ranked row", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	const errors = collectErrors(page);
	await expect(page.getByTestId("index-grid")).toBeVisible();
	await expect(page.getByTestId("explore-tab-index")).toHaveAttribute(
		"aria-selected",
		"true",
	);
	const rows = page.getByTestId("index-row");
	expect(await rows.count()).toBeGreaterThanOrEqual(2);
	for (const row of await rows.all()) {
		const ranked = await row
			.locator('[data-testid="index-cell"][data-ranked="true"]')
			.count();
		// A Chain alone over the coverage bar has nothing to beat: no badge.
		await expect(row.getByTestId("cheapest-badge")).toHaveCount(
			ranked > 1 ? 1 : 0,
		);
		await expect(row.getByTestId("only-chain")).toHaveCount(
			ranked === 1 ? 1 : 0,
		);
	}
	// The fixture day's hand-worked answer (question 1): Aldi for dairy.
	await expect(
		cell(page, "dairy-eggs", "gb-aldi").getByTestId("cheapest-badge"),
	).toBeVisible();
	await expect(cell(page, "drinks", "gb-tesco")).toContainText("£4.77");
	await expect(
		cell(page, "dairy-eggs", "gb-aldi").getByTestId("coverage"),
	).toHaveText(/^covers \d+ of \d+$/);
	// The row says how many shared items its totals compare (Asda has no eggs).
	await expect(
		page
			.locator('[data-testid="index-row"][data-category="dairy-eggs"]')
			.getByTestId("shared-items"),
	).toHaveText("compared on 4 shared items");
	// The legend says what "-" and a row with no totals mean.
	await expect(page.getByTestId("index-legend")).toContainText(
		"- means no total",
	);
	await expect(page.getByTestId("index-legend")).toContainText(
		"at least 3 Product types",
	);
	expect(errors).toEqual([]);
});

test("index.like-for-like: a low-coverage Chain shows covers n of m, greyed", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	const sainsburys = cell(page, "dairy-eggs", "gb-sainsburys");
	await expect(sainsburys).toHaveAttribute("data-ranked", "false");
	await expect(sainsburys.getByTestId("coverage")).toHaveText(
		/^covers 1 of \d+$/,
	);
	await expect(sainsburys.getByTestId("cheapest-badge")).toHaveCount(0);
	await expect(sainsburys).toHaveCSS("opacity", "0.7");
});

test("index.cards-toggle: My cards changes Tesco's cells and marks them card", async ({
	browser,
}) => {
	const page = await signedInPage(browser, CARD_HOLDER, "/explore");
	const tesco = cell(page, "drinks", "gb-tesco");
	await expect(tesco).toContainText("£4.77");
	await expect(page.getByTestId("card-mark")).toHaveCount(0);

	await page.getByTestId("cards-switch").click();
	await expect(page).toHaveURL(/cards=true/);
	await expect(tesco).toContainText("£4.37");
	await expect(tesco.getByTestId("card-mark")).toBeVisible();
	await expect(tesco.getByTestId("cheapest-badge")).toBeVisible();
	// Only the Chain whose card the Shopper holds uses Card prices.
	await expect(
		cell(page, "drinks", "gb-aldi").getByTestId("card-mark"),
	).toHaveCount(0);

	// A Shopper with no cards sees prices anyone pays with the switch on.
	const other = await signedInPage(
		browser,
		SHOPPER,
		page.url().replace(/^https?:\/\/[^/]+/, ""),
	);
	await expect(cell(other, "drinks", "gb-tesco")).toContainText("£4.77");
	await expect(other.getByTestId("card-mark")).toHaveCount(0);
});

test("index.per-chain-per-category: clicking a cell opens the Prices tab for that Category and Chain", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	await cell(page, "dairy-eggs", "gb-aldi").click();
	await expect(page.getByTestId("explore-tab-prices")).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page).toHaveURL(/categories=.*dairy-eggs/);
	// Only the shared Product types behind the total are listed.
	await expect(page).toHaveURL(/types=/);
	const rows = page.getByTestId("explore-row");
	await expect(rows.first()).toBeVisible();
	await expect(page.getByTestId("row-chain")).toHaveText(
		Array(await rows.count()).fill("Aldi"),
	);
});

test("index.per-chain-per-category: Bulgaria's grid ranks Sofia's Chains for bakery", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	await page
		.getByTestId("country-switch")
		.getByRole("button", { name: "Bulgaria" })
		.click();
	await expect(page).toHaveURL(/countries=.*BG/);
	const bakery = page.locator(
		'[data-testid="index-row"][data-category="bakery"]',
	);
	await expect(bakery.getByTestId("cheapest-badge")).toHaveCount(1);
	await expect(bakery).toContainText("€");
});

test("index.per-chain-per-category: on a phone each Category is a card with every Chain ranked on screen", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	await page.setViewportSize({ width: 390, height: 844 });
	const dairy = page.locator(
		'[data-testid="index-card"][data-category="dairy-eggs"]',
	);
	await expect(dairy).toBeVisible();
	await expect(page.getByTestId("index-grid")).toBeHidden();
	const chains = dairy.locator("button[data-chain]");
	await expect(chains).toHaveCount(5);
	// Ranked first, cheapest on top; every Chain fits the screen's width.
	await expect(chains.first()).toHaveAttribute("data-chain", "gb-aldi");
	await expect(chains.first()).toHaveAttribute("data-cheapest", "true");
	for (const chain of await chains.all()) {
		const box = await chain.boundingBox();
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
	}
	await expect(dairy.getByTestId("shared-items")).toHaveText(
		"compared on 4 shared items",
	);
});
