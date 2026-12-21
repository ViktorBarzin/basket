import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, signedInPage } from "./fixtures";

// Product types are shared data: a worker's write publishes to topic null,
// which reaches every open stream, whoever is signed in.
test("a Product type a worker adds shows in every open tab within 2 s, without a reload", async ({
	browser,
}) => {
	await addUser("tab-a@example.com", [app.usersGroup]);
	await addUser("tab-b@example.com", [app.usersGroup]);
	const a = await signedInPage(browser, "tab-a@example.com");
	const b = await signedInPage(browser, "tab-b@example.com");
	for (const page of [a, b]) {
		await page.getByLabel("Search Product types").fill("fanout check");
		await expect(page.getByTestId("no-types")).toBeVisible();
	}
	// Let both EventSources open before the write.
	await b.waitForTimeout(500);
	let reloaded = false;
	b.on("framenavigated", () => {
		reloaded = true;
	});

	await call("/published-type", { title: "fanout check type" });
	for (const page of [a, b])
		await expect(page.getByTestId("type-result")).toHaveText(
			["fanout check type"],
			{ timeout: 2_000 },
		);
	expect(reloaded).toBe(false);
});

test("after the LISTEN connection is killed, the other tab resyncs", async ({
	browser,
}) => {
	await addUser("resync@example.com", [app.usersGroup]);
	const b = await signedInPage(browser, "resync@example.com");
	await b.getByLabel("Search Product types").fill("written while nobody");
	await expect(b.getByTestId("no-types")).toBeVisible();
	await b.waitForTimeout(500);

	// A write that sends no NOTIFY: only a resync can bring it to the page.
	await call("/silent-item", { title: "written while nobody listened" });
	await b.waitForTimeout(500);
	await expect(b.getByTestId("no-types")).toBeVisible();

	await call("/kill-listen");
	await expect(b.getByTestId("type-result")).toHaveText(
		["written while nobody listened"],
		{ timeout: 15_000 },
	);
});
