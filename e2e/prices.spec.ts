import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

interface PriceFixture {
	ukMilkTypeId: string;
	bgMilkTypeId: string;
	sofiaStoreId: string;
	products: Record<string, string>;
}

// A worker that restarts after a failure runs beforeAll again: a new name,
// since the mock provider gives a re-added name a new sub.
const SHOPPER = `shopper-${Date.now()}@example.com`;
let fixture: PriceFixture;

test.beforeAll(async () => {
	fixture = (await call("/seed-prices")) as PriceFixture;
	await addUser(SHOPPER, [app.usersGroup]);
});

async function ukMilk(
	browser: Parameters<typeof signedInPage>[0],
): Promise<{ page: Page; errors: string[] }> {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/types/${fixture.ukMilkTypeId}?country=GB`,
	);
	const errors = collectErrors(page);
	await expect(page.getByTestId("type-rows")).toBeVisible();
	return { page, errors };
}

test("price.has-kind-and-source: semi-skimmed milk shows one row per Chain with unit price, kind, source and date seen", async ({
	browser,
}) => {
	const { page, errors } = await ukMilk(browser);
	await expect(
		page.getByRole("heading", { name: "semi-skimmed milk, 2 pints" }),
	).toBeVisible();
	const rows = page.getByTestId("type-row");
	await expect(rows).toHaveCount(4);
	for (const row of await rows.all()) {
		await expect(row.getByTestId("unit-price")).toContainText("/ L");
		await expect(row.getByTestId("price-kind").first()).toHaveText(
			/Shelf price|Promo price/,
		);
		await expect(row.getByTestId("price-source")).not.toBeEmpty();
		await expect(row.getByTestId("price-seen")).toHaveAttribute(
			"datetime",
			/^\d{4}-\d{2}-\d{2}$/,
		);
	}
	// Tesco has a second Product in the band: under its row, not a row of its own.
	const tesco = page.locator('[data-testid="type-row"][data-chain="tesco"]');
	await expect(tesco).toHaveCount(1);
	await tesco.getByText(/More at Tesco/).click();
	await expect(tesco.getByTestId("type-row-other")).toContainText(
		"Tesco Organic Semi Skimmed Milk 2 Pints",
	);
	expect(errors).toEqual([]);
});

test("price.card-needs-card: the Tesco row shows a Shelf price and a Card price labelled Clubcard", async ({
	browser,
}) => {
	const { page } = await ukMilk(browser);
	const tesco = page.locator('[data-testid="type-row"][data-chain="tesco"]');
	await expect(tesco.getByTestId("price-kind")).toHaveText([
		"Shelf price",
		"Clubcard price",
	]);
	await expect(tesco.getByTestId("unit-price")).toHaveText("£1.28 / L");
	await expect(tesco.getByTestId("card-price")).toHaveText("£1.25");
});

test("price.size-band: a 4 pint and a 1 pint bottle in the band are ranked per litre, and a Product outside the band is listed apart", async ({
	browser,
}) => {
	const { page } = await ukMilk(browser);
	const rows = page.getByTestId("type-row");
	await expect(rows.nth(0)).toHaveAttribute("data-chain", "asda");
	await expect(rows.nth(0).getByTestId("unit-price")).toHaveText("£0.73 / L");
	await expect(rows.nth(1)).toHaveAttribute("data-chain", "aldi");
	await expect(rows.nth(1).getByTestId("unit-price")).toHaveText("£1.14 / L");
	await expect(page.getByTestId("type-rows")).not.toContainText("6 Pints");
	await expect(page.getByTestId("outside-row")).toHaveCount(1);
	await expect(page.getByTestId("outside-row")).toContainText(
		"ASDA Semi Skimmed Milk 6 Pints",
	);
});

test("price.online-labelled: UK rows carry the label online", async ({
	browser,
}) => {
	const { page } = await ukMilk(browser);
	const rows = page.getByTestId("type-row");
	const count = await rows.count();
	expect(count).toBeGreaterThan(0);
	await expect(
		page.getByTestId("type-rows").getByTestId("label-online"),
	).toHaveText(Array(count).fill("online"));
});

test("price.history-kept: the product page lists every Price interval of a Product", async ({
	browser,
}) => {
	const { page, errors } = await ukMilk(browser);
	await page
		.locator('[data-testid="type-row"][data-chain="tesco"]')
		.getByTestId("product-name")
		.first()
		.click();
	await expect(page.getByTestId("product-title")).toHaveText(
		"Tesco British Semi Skimmed Milk 2 Pints",
	);
	await expect(page.getByTestId("product-code")).toHaveText("e2e-tesco-2pt");
	const intervals = page.getByTestId("price-interval");
	await expect(intervals).toHaveCount(3);
	await expect(page.getByTestId("price-history")).toContainText("£1.39");
	await expect(page.getByTestId("price-history")).toContainText("£1.45");
	await expect(page.getByTestId("price-history")).toContainText("£1.25");
	expect(errors).toEqual([]);
});

test("the language switch shows the pages in Bulgarian and keeps the choice", async ({
	browser,
}) => {
	const { page } = await ukMilk(browser);
	const saved = page.waitForResponse(
		(r) => r.url().includes("/_serverFn/") && r.request().method() === "POST",
	);
	await page.getByRole("button", { name: "Български" }).click();
	expect((await saved).status()).toBe(200);
	await expect(page.getByRole("link", { name: "Източници" })).toBeVisible();
	await expect(
		page
			.locator('[data-testid="type-row"][data-chain="tesco"]')
			.getByTestId("price-kind")
			.first(),
	).toHaveText("Цена на рафта");
	await page.reload();
	await expect(page.locator("html")).toHaveAttribute("lang", "bg");
	await expect(page.getByRole("link", { name: "Източници" })).toBeVisible();
	await page.getByRole("button", { name: "English" }).click();
	await expect(page.getByRole("link", { name: "Sources" })).toBeVisible();
});

test("collect.bg-government-file: with a Sofia Store picked, fresh milk shows that Store's Shelf and Promo prices and may need a card; price.in-store-wins: the gov-file price beats the cheaper Online price", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/types/${fixture.bgMilkTypeId}?country=BG`,
	);
	await page.getByTestId("store-picker").selectOption(fixture.sofiaStoreId);
	await expect(page).toHaveURL(new RegExp(`store=${fixture.sofiaStoreId}`));
	const kaufland = page.locator(
		'[data-testid="type-row"][data-chain="kaufland"]',
	);
	await expect(kaufland).toHaveCount(1);
	await expect(kaufland.getByTestId("price-source")).toHaveText("kzp-file");
	await expect(kaufland.getByTestId("price-kind")).toHaveText(["Promo price"]);
	await expect(kaufland.getByTestId("unit-price")).toHaveText("€1.59 / L");
	await expect(kaufland.getByTestId("label-card")).toHaveText(
		"may need a card",
	);
	await expect(kaufland.getByTestId("label-online")).toHaveCount(0);
	await kaufland.getByTestId("product-name").first().click();
	await expect(page.getByTestId("price-history")).toContainText("€1.89");
	await expect(page.getByTestId("price-history")).toContainText("€1.59");
});

test("price.online-labelled: a Product only eBag sells shows its eBag price with the label online", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/types/${fixture.bgMilkTypeId}?country=BG`,
	);
	const ebag = page.locator('[data-testid="type-row"][data-chain="ebag"]');
	await expect(ebag).toHaveCount(1);
	await expect(ebag.getByTestId("price-source")).toHaveText("ebag");
	await expect(ebag.getByTestId("label-online")).toHaveText("online");
	await expect(ebag.getByTestId("unit-price")).toHaveText("€2.29 / L");
});

test("fresh.source-status-visible: /sources shows one row per Source with Chain, Country, status, last good run, last outcome and stop reason", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/sources");
	const errors = collectErrors(page);
	const api = await page.request.get("/api/v1/sources");
	expect(api.status()).toBe(200);
	const { sources } = (await api.json()) as { sources: unknown[] };
	await expect(page.getByTestId("source-row")).toHaveCount(sources.length);

	const tesco = page.locator(
		'[data-testid="source-row"][data-slug="tesco-xapi"]',
	);
	await expect(tesco.getByTestId("source-chain")).toHaveText("Tesco");
	await expect(tesco).toContainText("UK");
	await expect(tesco.getByTestId("source-status")).toHaveText("ok");
	await expect(tesco.getByTestId("source-last-good")).not.toHaveText("never");
	await expect(tesco.getByTestId("source-outcome")).toContainText("ok");

	const blocked = page.locator(
		'[data-testid="source-row"][data-slug="sainsburys-api"]',
	);
	await expect(blocked.getByTestId("source-status")).toHaveText("blocked");
	await expect(blocked.getByTestId("source-outcome")).toContainText("blocked");
	await expect(blocked.getByTestId("source-stop-reason")).toContainText(
		"http_403",
	);
	await expect(blocked.getByTestId("source-last-good")).toHaveText("never");

	await page.getByRole("link", { name: "Bulgaria" }).click();
	await expect(page).toHaveURL(/country=BG/);
	await expect(
		page.locator('[data-testid="source-row"][data-slug="kzp-file"]'),
	).toContainText("Government price file");
	await expect(
		page.locator('[data-testid="source-row"][data-slug="tesco-xapi"]'),
	).toHaveCount(0);
	expect(errors).toEqual([]);
});

// Last: it ages Waitrose's Source for the rest of this stack's run.
test("fresh.stale-after-limit: with a Source's last ok Run moved 3 days back, its rows show stale and leave the ranking", async ({
	browser,
}) => {
	await call("/age-source", { slug: "waitrose-content", days: 3 });
	const { page } = await ukMilk(browser);
	await expect(
		page.locator('[data-testid="type-row"][data-chain="waitrose"]'),
	).toHaveCount(0);
	const stale = page.getByTestId("stale-row");
	await expect(stale).toHaveCount(1);
	await expect(stale).toContainText("Waitrose");
	await expect(stale.getByTestId("label-stale")).toHaveText("stale");
	// waitrose-content is a partial Source: it may run fine and still stop seeing a Product.
	await expect(stale.getByTestId("stale-reason")).toHaveText(
		"Not seen by its source for more than 2 days.",
	);

	await page.getByRole("link", { name: "Sources" }).click();
	await expect(
		page
			.locator('[data-testid="source-row"][data-slug="waitrose-content"]')
			.getByTestId("source-status"),
	).toHaveText("stale");
});
