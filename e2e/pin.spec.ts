import { expect, test } from "@playwright/test";

import { call } from "./fixtures";
import { newShopper } from "./shoppers";

const COFFEE = '[data-testid="due-item"][data-type="ground-coffee-227g"]';

/**
 * Ground coffee: Alcafe at Aldi (£2.19) is the cheapest; Tesco sells its
 * own (£2.50) and Lavazza (£4.50) (src/test/split-seed.ts).
 */
test("split.pinned-brand: pinning a coffee brand on /due makes /split show only that brand for it", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "pin");
	await call("/seed-split", { sub, myStores: ["A", "B"], coffee: true });
	await page.goto("/split?country=GB");
	await expect(
		page.getByTestId("split-item").filter({ hasText: "Alcafe Ground Coffee" }),
	).toHaveCount(1);

	await page.goto("/due?country=GB");
	const coffee = page.locator(COFFEE);
	await expect(coffee.getByTestId("pinned-brand")).toHaveText("any brand");
	await coffee.getByTestId("pin-toggle").click();
	await coffee.getByTestId("pin-brand").selectOption("Lavazza");
	await expect(coffee.getByTestId("pinned-brand")).toHaveText(
		"Pinned brand: Lavazza",
	);

	await page.goto("/split?country=GB");
	await expect(
		page.getByTestId("split-item").filter({ hasText: "Lavazza Ground Coffee" }),
	).toHaveCount(1);
	await expect(
		page.getByTestId("split-item").filter({ hasText: "Alcafe" }),
	).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("split.pinned-brand: after the pin is removed the cheapest brand returns", async ({
	browser,
}) => {
	const { page, sub, errors } = await newShopper(browser, "pin");
	await call("/seed-split", { sub, myStores: ["A", "B"], coffee: true });
	await page.goto("/due?country=GB");
	const coffee = page.locator(COFFEE);
	await coffee.getByTestId("pin-toggle").click();
	await coffee.getByTestId("pin-brand").selectOption("Lavazza");
	await expect(coffee.getByTestId("pinned-brand")).toHaveText(
		"Pinned brand: Lavazza",
	);
	await coffee.getByTestId("pin-toggle").click();
	await coffee.getByTestId("pin-brand").selectOption("");
	await expect(coffee.getByTestId("pinned-brand")).toHaveText("any brand");

	await page.goto("/split?country=GB");
	await expect(
		page.getByTestId("split-item").filter({ hasText: "Alcafe Ground Coffee" }),
	).toHaveCount(1);
	await expect(
		page.getByTestId("split-item").filter({ hasText: "Lavazza" }),
	).toHaveCount(0);
	expect(errors).toEqual([]);
});
