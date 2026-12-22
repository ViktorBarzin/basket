import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

interface PriceFixture {
	ukMilkTypeId: string;
	flavouredTypeId: string;
	products: Record<string, string>;
}

// A worker that restarts after a failure runs beforeAll again: new names,
// since the mock provider gives a re-added name a new sub.
const MOVER = `type-mover-${Date.now()}@example.com`;
const WATCHER = `type-watcher-${Date.now()}@example.com`;
const YAZOO = "Yazoo Strawberry Milk Drink 1L";
let fixture: PriceFixture;

test.beforeAll(async () => {
	fixture = (await call("/seed-prices")) as PriceFixture;
	await addUser(MOVER, [app.usersGroup]);
	await addUser(WATCHER, [app.usersGroup]);
});

test("type.shopper-corrects: a Shopper moves a flavoured milk to flavoured milk drink, and another Shopper's tabs show it under the new type only, without a reload", async ({
	browser,
}) => {
	const flavoured = fixture.products.flavoured ?? "";
	// Another Shopper watches the old type and the new one.
	const oldType = await signedInPage(
		browser,
		WATCHER,
		`/types/${fixture.ukMilkTypeId}?country=GB`,
	);
	await expect(oldType.getByTestId("type-rows")).toContainText(YAZOO);
	const newType = await oldType.context().newPage();
	await newType.goto(`/types/${fixture.flavouredTypeId}?country=GB`);
	await expect(newType.getByTestId("type-rows-empty")).toBeVisible();

	const page = await signedInPage(browser, MOVER, `/products/${flavoured}`);
	const errors = collectErrors(page);
	const move = page.getByTestId("move-type");
	await move.getByRole("searchbox").fill("flavoured");
	const option = move
		.getByTestId("move-type-option")
		.filter({ hasText: "flavoured milk drink, 1 L" });
	await option.getByRole("button", { name: "Move here" }).click();

	await expect(page.getByTestId("product-type")).toContainText(
		"flavoured milk drink, 1 L",
	);
	await expect(page.getByTestId("product-type")).toContainText(
		"set by a Shopper",
	);
	await expect(oldType.getByTestId("type-rows")).not.toContainText(YAZOO);
	await expect(
		newType.locator('[data-testid="type-row"][data-chain="asda"]'),
	).toContainText(YAZOO);
	expect(errors).toEqual([]);
});
