import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper } from "./shoppers";

interface Seed {
	stores: { A: string; B: string; C: string };
}

function seed(
	sub: string,
	opts: { myStores?: Array<"A" | "B" | "C">; clubcard?: boolean } = {},
): Promise<Seed> {
	return call("/seed-split", { sub, ...opts }) as Promise<Seed>;
}

/**
 * The seeded list is hand-worked case 01 plus tea bags, which no Store
 * prices. With the Clubcard, Tesco pays 330 for basmati rice, so Tesco
 * alone is £33.85, the Split £28.53 (Tesco £19.85, Aldi £8.68) and the
 * Saving £5.32 (src/test/split-seed.ts).
 */
test("split.at-most-n: at most 2 split-store blocks, each split-item under one Store", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	const { stores } = await seed(sub);
	// Set up through the pages, as a Shopper does.
	await page.goto("/stores?country=GB");
	for (const [id, text] of [
		[stores.A, "Shoreditch"],
		[stores.B, "Hackney Road"],
		[stores.C, "Dalston"],
	] as const) {
		await page.getByTestId("pick-search").fill(text);
		await page
			.locator(`[data-testid="store-option"][data-store="${id}"]`)
			.click();
		await expect(
			page.locator(`[data-testid="my-store"][data-store="${id}"]`),
		).toBeVisible();
	}
	await page
		.locator('[data-testid="loyalty-card"][data-chain="Tesco"]')
		.click();
	await expect(
		page.locator('[data-testid="loyalty-card"][data-chain="Tesco"]'),
	).toHaveAttribute("aria-checked", "true");
	await page.goto("/split");
	await expect(page.getByTestId("split-store")).toHaveCount(2);
	await expect(page.getByTestId("split-item")).toHaveCount(15);
	await expect(
		page.locator(
			`[data-testid="split-store"][data-store="${stores.A}"] [data-testid="split-item"]`,
		),
	).toHaveCount(7);
	await expect(
		page.locator(
			`[data-testid="split-store"][data-store="${stores.B}"] [data-testid="split-item"]`,
		),
	).toHaveCount(8);
	await expect(page.getByTestId("split-total")).toHaveText("£28.53");
	expect(errors).toEqual([]);
});

test("split.shows-saving: split-total, cheapest-single and saving show the hand-worked amounts", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A", "B", "C"], clubcard: true });
	await page.goto("/split?country=GB");
	await expect(page.getByTestId("split-total")).toHaveText("£28.53");
	const single = page.getByTestId("cheapest-single");
	await expect(single).toContainText("Tesco Express Shoreditch");
	await expect(single).toContainText("£33.85");
	await expect(page.getByTestId("saving-amount")).toHaveText("£5.32");
	const totals = page.getByTestId("split-store-total");
	await expect(totals).toHaveText(["£19.85", "£8.68"]);
	expect(errors).toEqual([]);
});

test('split.shows-sources: each split-item shows its price kind, and an Online price shows "online"', async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A", "B", "C"], clubcard: true });
	await page.goto("/split?country=GB");
	const items = page.getByTestId("split-item");
	await expect(items).toHaveCount(15);
	for (const item of await items.all())
		await expect(item.getByTestId("price-kind")).toHaveCount(1);
	// The Clubcard price for basmati rice.
	const card = page.locator('[data-testid="split-item"][data-kind="card"]');
	await expect(card).toHaveCount(1);
	await expect(card.getByTestId("price-kind")).toHaveText("Card price");
	// Every UK Price is Online except the Tesco Receipt price for porridge oats.
	await expect(page.getByTestId("label-online")).toHaveCount(14);
	await expect(page.getByTestId("label-online").first()).toHaveText("online");
	expect(errors).toEqual([]);
});

test("split.reports-skipped-saving: with a Minimum saving of 50 GBP, skipped-store names the Store and what it would save", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A", "B", "C"], clubcard: true });
	await page.goto("/stores?country=GB");
	await page.getByTestId("min-saving").fill("50");
	await page.getByTestId("min-saving-save").click();
	await expect(page.getByText("(£50.00)")).toBeVisible();
	await page.goto("/split?country=GB");
	await expect(page.getByTestId("split-store")).toHaveCount(1);
	const skipped = page.getByTestId("skipped-store");
	await expect(skipped).toContainText("Aldi Hackney Road");
	await expect(skipped).toContainText("£5.32");
	await expect(page.getByTestId("split-total")).toHaveText("£33.85");
	expect(errors).toEqual([]);
});

test("split.unpriced-listed: an item with no fresh price is an unpriced-item with its reason and is not in split-total", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A", "B", "C"], clubcard: true });
	await page.goto("/split?country=GB");
	const tea = page.locator(
		'[data-testid="unpriced-item"][data-type="tea-bags-80"]',
	);
	await expect(tea).toContainText("No fresh price at My stores");
	await expect(page.getByTestId("unpriced-item")).toHaveCount(1);
	// The 15 priced items alone make the total.
	await expect(page.getByTestId("split-total")).toHaveText("£28.53");
	expect(errors).toEqual([]);
});

test("split.shows-saving: with one London Store no saving is shown", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A"] });
	await page.goto("/split?country=GB");
	await expect(page.getByTestId("split-store")).toHaveCount(1);
	await expect(page.getByTestId("split-total")).toHaveText("£34.05");
	await expect(page.getByTestId("no-saving")).toBeVisible();
	await expect(page.getByTestId("saving")).toHaveCount(0);
	await expect(page.getByTestId("cheapest-single")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("split.lowest-total: a Due list edit refreshes the open Split", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "split");
	await seed(sub, { myStores: ["A"] });
	await page.goto("/split?country=GB");
	await expect(page.getByTestId("split-total")).toHaveText("£34.05");
	// Remove strawberry jam (Tesco £4.00) in another tab of the same Shopper.
	const other = await page.context().newPage();
	await other.goto("/due?country=GB");
	await other
		.locator('[data-testid="due-item"][data-type="strawberry-jam-340g"]')
		.getByTestId("due-remove")
		.click();
	await expect(
		other.locator('[data-testid="due-item"][data-type="strawberry-jam-340g"]'),
	).toHaveCount(0);
	await expect(page.getByTestId("split-total")).toHaveText("£30.05");
	expect(errors).toEqual([]);
});
