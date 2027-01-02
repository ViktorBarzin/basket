import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper } from "./shoppers";

test("shopper.language: switching to bg shows the pages in Bulgarian and Product types by name_bg, while Receipt lines keep the shop's wording", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "settings");
	await call("/seed-due", {
		sub,
		type: "white-bread-800g",
		daysAgo: [14, 7],
		country: "GB",
	});
	const { receiptId } = (await call("/seed-receipt", { sub })) as {
		receiptId: string;
	};
	await page.goto("/settings");
	// A click before hydration changes nothing, so retry until the page answers.
	await expect(async () => {
		await page
			.getByTestId("language-setting")
			.getByRole("radio", { name: "Български" })
			.click();
		await expect(
			page.getByRole("link", { name: "Касови бележки" }),
		).toBeVisible({ timeout: 1_000 });
	}).toPass();
	await expect(page.getByRole("heading", { name: "Настройки" })).toBeVisible();

	await page.goto("/due?country=GB");
	await expect(
		page.getByRole("heading", { name: "За купуване" }),
	).toBeVisible();
	await expect(
		page.locator('[data-testid="due-item"][data-type="white-bread-800g"]'),
	).toContainText("бял нарязан хляб, 800 г");

	await page.goto(`/receipts/${receiptId}`);
	const line = page.getByTestId("receipt-line").first();
	await expect(line.getByTestId("line-name-text")).toHaveText(
		"TESCO SEMI SKIM MILK 4PT",
	);
	await expect(line.getByTestId("line-type")).toHaveText(
		"полуобезмаслено мляко, 2 пинти",
	);
	// The choice is kept for the next visit.
	await page.reload();
	await expect(
		page.getByRole("link", { name: "Касови бележки" }),
	).toBeVisible();
	expect(errors).toEqual([]);
});
