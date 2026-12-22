import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { exploreHref } from "../src/lib/explore-url";
import { type ViewInput, ViewSchema } from "../src/lib/view";
import {
	addUser,
	call,
	collectErrors,
	E2E_PHOTO_HOST,
	signedInPage,
} from "./fixtures";

interface PriceFixture {
	ukMilkTypeId: string;
	products: Record<string, string>;
}

// e2e/prices-control.ts gives the ASDA 4 pint (the cheapest per litre) and
// the Tesco 2 pint a photo; the Aldi 1 pint has none.
const ASDA = `${E2E_PHOTO_HOST}/asda-4pt.png`;
const TESCO = `${E2E_PHOTO_HOST}/tesco-2pt.png`;

const SHOPPER = `photos-${Date.now()}@example.com`;
let fixture: PriceFixture;

test.beforeAll(async () => {
	fixture = (await call("/seed-prices")) as PriceFixture;
	await addUser(SHOPPER, [app.usersGroup]);
});

const explorePath = (view: ViewInput) =>
	exploreHref("", ViewSchema.parse(view));

test("product.photo: on the Product type page each Product row shows its photo, and a Product with none shows a placeholder", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/types/${fixture.ukMilkTypeId}?country=GB`,
	);
	const errors = collectErrors(page);
	await expect(page.getByTestId("type-rows")).toBeVisible();
	const row = (chain: string) =>
		page.locator(`[data-testid="type-row"][data-chain="${chain}"]`);
	const asda = row("asda").getByTestId("product-photo");
	await expect(asda).toHaveAttribute("src", ASDA);
	await expect(asda).toHaveAttribute("loading", "lazy");
	await expect(asda).toHaveAttribute("referrerpolicy", "no-referrer");
	await expect(asda).toHaveAttribute("width", "40");
	await expect(asda).toHaveAttribute("height", "40");
	await expect(
		row("tesco").getByTestId("product-photo").first(),
	).toHaveAttribute("src", TESCO);
	await expect(row("aldi").getByTestId("photo-placeholder")).toBeVisible();
	await expect(row("aldi").getByTestId("product-photo")).toHaveCount(0);
	// The page header shows the type's photo: its cheapest fresh Product's.
	await expect(
		page.locator("header").getByTestId("product-photo").first(),
	).toHaveAttribute("src", ASDA);
	expect(errors).toEqual([]);
});

test("product.photo: the product page shows the Product's photo large, and a placeholder when it fails to load", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/products/${fixture.products["tesco-2pt"]}`,
	);
	await expect(page.getByTestId("product-title")).toBeVisible();
	const photo = page.getByTestId("product-photo");
	await expect(photo).toHaveAttribute("src", TESCO);
	await expect(photo).toHaveAttribute("width", "128");
	await expect
		.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
		.toBeGreaterThan(0);

	// The Chain's server no longer has the photo: the placeholder takes its place.
	const broken = await signedInPage(browser, SHOPPER, "/");
	await broken.route(ASDA, (route) => route.fulfill({ status: 404 }));
	await broken.goto(`/products/${fixture.products["asda-4pt"]}`);
	await expect(broken.getByTestId("product-title")).toBeVisible();
	await expect(broken.getByTestId("photo-placeholder")).toBeVisible();
	await expect(broken.getByTestId("product-photo")).toHaveCount(0);
});

test("explore.photos: the home page list and the search results show a photo per Product type and Product", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/");
	const errors = collectErrors(page);
	await page.locator('input[type="search"]').first().fill("semi-skimmed");
	const type = page
		.getByTestId("type-search")
		.getByRole("link", { name: /semi-skimmed milk, 2 pints/ });
	await expect(type.getByTestId("product-photo")).toHaveAttribute("src", ASDA);

	const results = page.getByTestId("search-results");
	await page.goto("/types?country=GB&q=semi-skimmed");
	await expect(
		results
			.getByRole("link", { name: /semi-skimmed milk, 2 pints/ })
			.getByTestId("product-photo"),
	).toHaveAttribute("src", ASDA);
	await page.goto("/types?country=GB&q=Tesco%20British%20Semi");
	await expect(
		results
			.getByRole("link", { name: /Tesco British Semi Skimmed Milk 2 Pints/ })
			.getByTestId("product-photo"),
	).toHaveAttribute("src", TESCO);
	await page.goto("/types?country=GB&q=Cowbelle");
	await expect(
		results
			.getByRole("link", { name: /Cowbelle Semi Skimmed Milk 1 Pint/ })
			.getByTestId("photo-placeholder"),
	).toBeVisible();
	expect(errors).toEqual([]);
});

test("explore.photos: Explore's Prices rows and Groups by Product type show a photo per row", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		explorePath({
			show: "prices",
			countries: ["GB"],
			types: ["semi-skimmed-milk-2-pints"],
		}),
	);
	const errors = collectErrors(page);
	const table = page.getByTestId("explore-table");
	const priceRow = (name: string) =>
		table.getByTestId("explore-row").filter({ hasText: name }).first();
	await expect(
		priceRow("Tesco British Semi Skimmed Milk 2 Pints").getByTestId(
			"product-photo",
		),
	).toHaveAttribute("src", TESCO);
	await expect(
		priceRow("Cowbelle Semi Skimmed Milk 1 Pint").getByTestId(
			"photo-placeholder",
		),
	).toBeVisible();

	await page.goto(
		explorePath({
			show: "groups",
			countries: ["GB"],
			types: ["semi-skimmed-milk-2-pints"],
			groupBy: ["type"],
		}),
	);
	const group = page
		.getByTestId("explore-table")
		.getByTestId("group-row")
		.first();
	await expect(group.getByTestId("product-photo")).toHaveAttribute("src", ASDA);

	await page.goto(
		explorePath({
			show: "groups",
			countries: ["GB"],
			types: ["semi-skimmed-milk-2-pints"],
			groupBy: ["product"],
		}),
	);
	const byProduct = (name: string) =>
		page
			.getByTestId("explore-table")
			.getByTestId("group-row")
			.filter({ hasText: name });
	await expect(
		byProduct("Tesco British Semi Skimmed Milk 2 Pints").getByTestId(
			"product-photo",
		),
	).toHaveAttribute("src", TESCO);
	await expect(
		byProduct("Cowbelle Semi Skimmed Milk 1 Pint").getByTestId(
			"photo-placeholder",
		),
	).toBeVisible();
	expect(errors).toEqual([]);
});

// A 10 x 20 PNG: taller than wide, as many Chains' photos of bottles and
// clothes are.
const PORTRAIT = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAAAAACRhfOKAAAAD0lEQVR4nGNogAOG4cYEAPtSZAEfHgIKAAAAAElFTkSuQmCC",
	"base64",
);

test("product.photo: a portrait photo fits inside its square frame and is not cropped", async ({
	browser,
}) => {
	const page = await signedInPage(
		browser,
		SHOPPER,
		`/types/${fixture.ukMilkTypeId}?country=GB`,
	);
	await page
		.context()
		.route(ASDA, (route) =>
			route.fulfill({ status: 200, contentType: "image/png", body: PORTRAIT }),
		);
	await page.reload();
	const photo = page
		.locator('[data-testid="type-row"][data-chain="asda"]')
		.getByTestId("product-photo");
	await expect
		.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalHeight))
		.toBe(20);
	const fit = await photo.evaluate((img: HTMLImageElement) => {
		const box = img.getBoundingClientRect();
		const frame = (img.parentElement as HTMLElement).getBoundingClientRect();
		return (
			box.top >= frame.top &&
			box.bottom <= frame.bottom &&
			box.left >= frame.left &&
			box.right <= frame.right
		);
	});
	expect(fit).toBe(true);
});
