import { expect, type Page, test } from "@playwright/test";

import { app } from "../src/app.config";
import { exploreHref } from "../src/lib/explore-url";
import { type ViewInput, ViewSchema } from "../src/lib/view";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

const SHOPPER = `explore-shopper-${Date.now()}@example.com`;
const OTHER = `explore-other-${Date.now()}@example.com`;
/** Chooses Bulgarian, which is kept in their settings, so has its own Shopper. */
const BG_SHOPPER = `explore-bg-${Date.now()}@example.com`;

test.beforeAll(async () => {
	await call("/seed-explore");
	await addUser(SHOPPER, [app.usersGroup]);
	await addUser(OTHER, [app.usersGroup]);
	await addUser(BG_SHOPPER, [app.usersGroup]);
});

/** The path of an /explore link for a View. */
function explorePath(view: ViewInput): string {
	return exploreHref("", ViewSchema.parse(view));
}

/** Every row's text, once the answer for the current link has settled. */
async function rowTexts(page: Page, testId: string): Promise<string[]> {
	await expect(page.getByTestId("explore-answer")).toHaveAttribute(
		"aria-busy",
		"false",
	);
	return page.getByTestId(testId).allInnerTexts();
}

test("explore.view-in-link: changing a filter updates the table in under 1 s and the link describes the view", async ({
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
	const kinds = page.getByTestId("explore-table").getByTestId("price-kind");
	expect(await kinds.allInnerTexts()).toContain("SHELF");

	await page.getByTestId("filter-kinds").locator("summary").click();
	const started = Date.now();
	await page
		.getByTestId("filter-kinds")
		.getByRole("checkbox", { name: "Promo" })
		.check();
	await expect
		.poll(async () => {
			const texts = await kinds.allInnerTexts();
			return texts.length > 0 && texts.every((k) => k === "PROMO");
		})
		.toBe(true);
	expect(Date.now() - started).toBeLessThan(1000);
	await expect(page).toHaveURL(/kinds=%5B%22promo%22%5D/);
	await expect(page).toHaveURL(/categories=%5B%22dairy-eggs%22%5D/);
	expect(errors).toEqual([]);
});

test("explore.view-in-link: copy the link into a new tab, same view", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/explore");
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
	await expect(page.getByTestId("index-grid")).toBeVisible();

	// Question 4, built by hand: UK dairy promo prices in the last 7 days, by Chain.
	await page.getByTestId("explore-tab-groups").click();
	await page.getByTestId("filter-categories").locator("summary").click();
	await page
		.getByTestId("filter-categories")
		.getByRole("checkbox", { name: "Dairy and eggs" })
		.check();
	await page.keyboard.press("Escape");
	await page.getByTestId("filter-kinds").locator("summary").click();
	await page
		.getByTestId("filter-kinds")
		.getByRole("checkbox", { name: "Promo" })
		.check();
	await page.keyboard.press("Escape");
	await page.getByTestId("filter-when").locator("summary").click();
	await page
		.getByTestId("filter-when")
		.getByRole("button", { name: "Date range" })
		.click();
	await page.keyboard.press("Escape");
	await expect(page).toHaveURL(/when=/);
	const rows = await rowTexts(page, "group-row");
	expect(rows.length).toBeGreaterThan(0);

	await page.getByTestId("copy-link").click();
	await expect(page.getByTestId("copy-link")).toHaveText("Link copied");
	const link = await page.evaluate(() => navigator.clipboard.readText());
	expect(new URL(link).pathname).toBe("/explore");

	const tab = await page.context().newPage();
	await tab.goto(link);
	await expect(tab.getByTestId("explore-tab-groups")).toHaveAttribute(
		"aria-selected",
		"true",
	);
	expect(await rowTexts(tab, "group-row")).toEqual(rows);
});

test("explore.view-in-link: another Shopper opening the link sees the same view on their own data", async ({
	browser,
}) => {
	const path = explorePath({
		show: "groups",
		countries: ["GB"],
		types: ["butter-250g"],
		groupBy: ["brand"],
		sort: [{ by: "min", dir: "asc" }],
	});
	const mine = await signedInPage(browser, SHOPPER, path);
	const theirs = await signedInPage(browser, OTHER, path);
	const rows = await rowTexts(mine, "group-row");
	expect(rows.length).toBeGreaterThan(1);
	expect(await rowTexts(theirs, "group-row")).toEqual(rows);
});

test("explore.filters: an empty view says which filter emptied it and clears it", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({
			show: "prices",
			countries: ["GB"],
			chains: ["gb-tesco"],
			categories: ["bakery"],
		}),
	);
	await expect(page.getByTestId("explore-empty")).toBeVisible();
	await expect(page.getByTestId("emptied-by")).toHaveAttribute(
		"data-filter",
		"categories",
	);
	await expect(page.getByTestId("emptied-by")).toHaveText(
		"The Categories filter removed the last rows.",
	);
	await page.getByTestId("clear-emptied-by").click();
	await expect(page.getByTestId("explore-row").first()).toBeVisible();
	await expect(page).not.toHaveURL(/categories=/);
	await expect(page).toHaveURL(/chains=/);
});

test("explore.no-cross-country-sums: removing the Country filter on Groups puts Country first", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({ show: "groups", countries: ["GB"], groupBy: ["category"] }),
	);
	const header = page.getByTestId("explore-table").locator("thead th").first();
	await expect(header).toHaveText(/Category/);
	await page
		.getByTestId("country-switch")
		.getByRole("button", { name: "Both" })
		.click();
	await expect(page).not.toHaveURL(/countries=/);
	await expect(header).toHaveText(/Country/);
	await expect(page.getByTestId("country-first")).toBeVisible();
	const first = await rowTexts(page, "group-row");
	expect(first.some((r) => r.startsWith("GB"))).toBe(true);
	expect(first.some((r) => r.startsWith("BG"))).toBe(true);
});

test("explore.group-and-sort: a column header sorts the groups both ways", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({ show: "groups", countries: ["GB"], groupBy: ["chain"] }),
	);
	// Groups with a unit price, per unit: kg and L are never compared.
	const minsByUnit = async () => {
		await rowTexts(page, "group-row");
		const byUnit = new Map<string, number[]>();
		for (const text of await page
			.getByTestId("group-minUnit")
			.allInnerTexts()) {
			const match = /([\d.,]+) \/ (\S+)/.exec(text);
			if (!match?.[1] || !match[2]) continue;
			const list = byUnit.get(match[2]) ?? [];
			list.push(Number(match[1].replace(/,/g, "")));
			byUnit.set(match[2], list);
		}
		return byUnit;
	};
	const asc = await minsByUnit();
	expect(asc.size).toBeGreaterThan(1);
	for (const list of asc.values())
		expect(list).toEqual([...list].sort((a, b) => a - b));
	await page.getByRole("button", { name: "Min" }).click();
	await expect(page).toHaveURL(/desc/);
	for (const [unit, list] of await minsByUnit())
		expect(list).toEqual([...(asc.get(unit) ?? [])].sort((a, b) => b - a));
});

test("explore.pivot: Categories by Chains with the median unit price in each cell", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({
			show: "pivot",
			countries: ["GB"],
			chains: ["gb-aldi", "gb-lidl"],
			pivot: { rows: "category", cols: "chain", value: "median" },
		}),
	);
	const grid = page.getByTestId("pivot-grid");
	await expect(grid.locator("thead th")).toHaveText([
		"Category",
		"Aldi",
		"Lidl",
	]);
	await expect(
		page.locator('[data-testid="pivot-cell"][data-mixed="false"]').first(),
	).toContainText("£");
	// A Category row mixes Product types, so no cell is marked lowest.
	await expect(page.getByTestId("mixed-types-note")).toBeVisible();
	await expect(
		page.locator('[data-testid="pivot-cell"][data-lowest="true"]'),
	).toHaveCount(0);
	// Product types as rows compare one item across Chains.
	await page.getByTestId("pivot-rows").selectOption("type");
	await expect(page).toHaveURL(/type/);
	await expect(page.getByTestId("mixed-types-note")).toHaveCount(0);
	await expect(
		page.locator('[data-testid="pivot-cell"][data-lowest="true"]').first(),
	).toBeVisible();
	await page.getByTestId("pivot-value").selectOption("count");
	await expect(page).toHaveURL(/count/);
	await expect(page.getByTestId("pivot-cell").first()).toHaveText(/^\d+$/);
});

test("fresh.stale-after-limit: stale Prices are greyed and labelled", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({ show: "prices", countries: ["GB"], stale: "only" }),
	);
	const rows = page.getByTestId("explore-row");
	await expect(rows.first()).toBeVisible();
	for (const row of await rows.all()) {
		await expect(row).toHaveAttribute("data-stale", "true");
		await expect(row.getByTestId("label-stale")).toBeVisible();
	}
	await expect(rows.first()).toHaveCSS("opacity", "0.6");
});

test("explore.view-in-link: a link with a bad key still opens and says what it left out", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		"/explore?show=prices&countries=%5B%22GB%22%5D&kinds=%5B%22gold%22%5D&colour=red",
	);
	await expect(page.getByTestId("explore-row").first()).toBeVisible();
	await expect(page.getByTestId("ignored-keys")).toContainText("kinds");
	await expect(page.getByTestId("ignored-keys")).toContainText("colour");
});

test("explore.view-in-link: a link with a Category that does not exist names it and offers the one it meant", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		"/explore?show=prices&countries=%5B%22GB%22%5D&categories=%5B%22dairy%22%5D",
	);
	const note = page.getByTestId("unknown-key");
	await expect(note).toContainText(
		"dairy is not a Category. Did you mean dairy-eggs?",
	);
	await expect(page.getByTestId("emptied-by")).toHaveCount(0);
	await note.getByTestId("use-suggestion").click();
	await expect(page).toHaveURL(/categories=%5B%22dairy-eggs%22%5D/);
	await expect(page.getByTestId("explore-row").first()).toBeVisible();
	await expect(page.getByTestId("unknown-keys")).toHaveCount(0);
});

test("agent.same-queries: Use from an agent shows the same View as an API call", async ({
	browser,
}) => {
	const path = explorePath({
		show: "prices",
		countries: ["GB"],
		chains: ["gb-tesco"],
		categories: ["drinks"],
		kinds: ["card"],
	});
	const page = await signedInPage(browser, SHOPPER, path);
	await page.getByText("Use from an agent").click();
	const curl = await page
		.getByTestId("agent-call")
		.locator("pre")
		.first()
		.innerText();
	const body = /-d '(.+)'$/s.exec(curl)?.[1] ?? "";
	const answer = await page.request.post("/api/v1/query", {
		headers: { origin: new URL(page.url()).origin },
		data: JSON.parse(body),
	});
	expect(answer.status()).toBe(200);
	const json = (await answer.json()) as { rows: Array<{ priceId: number }> };
	const ids = await page
		.getByTestId("explore-row")
		.evaluateAll((rows) =>
			rows.map((r) => Number(r.getAttribute("data-price-id"))),
		);
	expect(json.rows.map((r) => r.priceId)).toEqual(ids);
});

test("explore.filters: in Bulgarian, Product types, kinds and units read in Bulgarian", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		BG_SHOPPER,
		explorePath({
			show: "prices",
			countries: ["BG"],
			types: ["fresh-milk-3-1l"],
			kinds: ["shelf"],
		}),
	);
	const saved = page.waitForResponse(
		(r) => r.url().includes("/_serverFn/") && r.request().method() === "POST",
	);
	await page.getByRole("button", { name: "Български" }).click();
	expect((await saved).status()).toBe(200);
	await page.reload();
	const row = page.getByTestId("explore-row").first();
	await expect(row).toContainText("Прясно мляко от 2 % до 3.6 % 1 л");
	await expect(row).toContainText("Редовна цена");
	await expect(row.getByTestId("row-unit-price")).toContainText("/ л");
	await expect(row).not.toContainText("fresh milk");
});

test("explore.filters: on a phone the filters fold away and each Price is a card with its unit price first", async ({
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
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(page.getByTestId("filters-toggle")).toBeVisible();
	await expect(page.getByTestId("filter-chains")).toBeHidden();
	const card = page.getByTestId("explore-cards").locator("li").first();
	await expect(card).toBeInViewport();
	await expect(card).toContainText(/^£\d+\.\d{2} \/ (kg|l|piece)/);
	await expect(page.getByTestId("explore-table")).toBeHidden();
	await page.getByTestId("filters-toggle").click();
	await expect(page.getByTestId("filter-chains")).toBeVisible();
});

test("explore.photos: on a phone each group card shows its photo and keeps every figure inside the card", async ({
	browser,
}) => {
	for (const groupBy of [["type"], ["product"]] as const) {
		const page = await signedInPage(
			browser,
			SHOPPER,
			explorePath({ show: "groups", countries: ["GB"], groupBy: [...groupBy] }),
		);
		await page.setViewportSize({ width: 390, height: 844 });
		const cards = page.getByTestId("group-card");
		await expect(cards.first()).toBeVisible();
		await expect(
			cards
				.first()
				.locator(
					'[data-testid="product-photo"], [data-testid="photo-placeholder"]',
				),
		).toHaveCount(1);
		const overflow = await page.evaluate(() => ({
			page: document.documentElement.scrollWidth,
			figures: [
				...document.querySelectorAll('[data-testid="group-card"] dd'),
			].filter((dd) => dd.scrollWidth > dd.clientWidth).length,
		}));
		expect(overflow).toEqual({ page: 390, figures: 0 });
		await page.close();
	}
});

test("explore.group-and-sort: on a phone each group is a card with its sort figure on screen", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({ show: "groups", countries: ["GB"], groupBy: ["chain"] }),
	);
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(page.getByTestId("explore-table")).toBeHidden();
	const card = page.getByTestId("group-card").first();
	await expect(card).toBeInViewport();
	const box = await card.boundingBox();
	expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
	await expect(card).toContainText(/Min/);
	await expect(card).toContainText(/Median/);
	await expect(card).toContainText(/Max/);
	await page
		.getByTestId("group-card-sort")
		.getByRole("button", { name: "Max" })
		.click();
	await expect(page).toHaveURL(/max/);
});
