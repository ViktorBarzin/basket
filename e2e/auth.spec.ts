import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

test("a signed-out visitor sees the home page with a sign-in link", async ({
	page,
}) => {
	const errors = collectErrors(page);
	await addUser("newcomer@example.com", [app.usersGroup]);
	await call("/login-as", { username: "newcomer@example.com" });
	const home = await page.goto("/");
	expect(home?.status()).toBe(200);
	await expect(
		page.getByRole("heading", { name: app.displayName }),
	).toBeVisible();
	const signIn = page.getByRole("link", { name: "Sign in" });
	await expect(signIn).toHaveAttribute("href", "/api/auth/start?return=%2F");
	await signIn.click();
	await expect(page.getByTestId("username")).toHaveText("newcomer@example.com");
	expect(errors).toEqual([]);
});

test("a member signs in through the provider and searches the Product types", async ({
	browser,
}) => {
	await addUser("member@example.com", [app.usersGroup]);
	const page = await signedInPage(browser, "member@example.com");
	const errors = collectErrors(page);
	await expect(page.getByTestId("username")).toHaveText("member@example.com");
	await expect(page.getByTestId("type-search")).toBeVisible();
	await page.getByLabel("Search Product types").fill("semi-skimmed");
	await expect(page.getByTestId("type-result")).toHaveText([
		"semi-skimmed milk, 2 pints",
	]);
	await page.getByRole("button", { name: "Bulgaria" }).click();
	await page.getByLabel("Search Product types").fill("прясно мляко");
	await expect(page.getByTestId("type-result")).toHaveText([
		"fresh milk 3%, 1 L",
	]);
	// Names follow the Shopper's language, not the Country.
	await page.getByRole("button", { name: "Български" }).click();
	await expect(page.getByTestId("type-result").first()).toContainText(
		"Прясно мляко",
	);
	expect(errors).toEqual([]);
});

test("on a phone the More tab holds the rest of the navigation with a long email inside the screen", async ({
	browser,
}) => {
	const email = "a-long-family-member-name@example.com";
	await addUser(email, [app.usersGroup]);
	const page = await signedInPage(browser, email);
	await page.setViewportSize({ width: 390, height: 800 });
	await page.getByRole("button", { name: "More" }).click();
	const user = page.getByTestId("username");
	await expect(user).toBeVisible();
	await expect(user).toHaveText(email);
	const name = await user.boundingBox();
	if (!name) throw new Error("navigation not laid out");
	expect(name.x).toBeGreaterThanOrEqual(0);
	expect(name.x + name.width).toBeLessThanOrEqual(390);
	await expect(page.getByRole("link", { name: "Product types" })).toBeVisible();
	// Picking a destination closes the menu.
	await page.getByRole("link", { name: "Categories" }).click();
	await expect(page).toHaveURL(/\/categories$/);
	await expect(page.getByRole("link", { name: "Product types" })).toBeHidden();
});

test("a non-member waits on /pending until an admin approves", async ({
	browser,
}) => {
	await addUser("asker@example.com", []);
	const asker = await signedInPage(browser, "asker@example.com");
	await expect(asker).toHaveURL(/\/pending$/);
	await expect(asker.getByTestId("access-pending")).toContainText(
		"asker@example.com",
	);

	await addUser("boss@example.com", [app.adminsGroup]);
	const boss = await signedInPage(
		browser,
		"boss@example.com",
		"/admin/requests",
	);
	const request = boss
		.getByTestId("access-request")
		.filter({ hasText: "asker@example.com" });
	await expect(request).toBeVisible();
	await request.getByRole("button", { name: "Approve" }).click();
	await expect(
		boss.getByTestId("access-request").filter({ hasText: "asker@example.com" }),
	).toHaveCount(0);

	await asker.getByRole("button", { name: "Check again" }).click();
	await expect(asker.getByTestId("access-granted")).toBeVisible();
	await asker.getByRole("link", { name: `Open ${app.displayName}` }).click();
	await expect(asker.getByTestId("username")).toHaveText("asker@example.com");
});

test("the approval page refuses a member who is not an admin", async ({
	browser,
}) => {
	await addUser("plain@example.com", [app.usersGroup]);
	const page = await signedInPage(
		browser,
		"plain@example.com",
		"/admin/requests",
	);
	await expect(page.getByRole("alert")).toContainText("admins only");
});

test("shopper.invite-only: a person not approved lands on the access request page and cannot open /receipts", async ({
	browser,
}) => {
	await addUser("uninvited@example.com", []);
	const page = await signedInPage(browser, "uninvited@example.com");
	await expect(page).toHaveURL(/\/pending$/);
	await page.goto("/receipts");
	await expect(page).toHaveURL(/\/pending$/);
	await page.goto("/due");
	await expect(page).toHaveURL(/\/pending$/);
});
