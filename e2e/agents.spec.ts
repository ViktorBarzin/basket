import { expect, test } from "@playwright/test";

import { app } from "../src/app.config";
import { addUser, call, collectErrors, signedInPage } from "./fixtures";

// A worker that restarts after a failure runs beforeAll again: new names,
// since the mock provider gives a re-added name a new sub.
const SHOPPER = `agents-shopper-${Date.now()}@example.com`;
const AGENT = `agent-${Date.now()}`;

test.beforeAll(async () => {
	await addUser(SHOPPER, [app.usersGroup]);
});

test("agent.token-required: a Shopper makes a link code, the agent links with it, and the Shopper unlinks it", async ({
	browser,
}) => {
	const page = await signedInPage(browser, SHOPPER, "/agents");
	const errors = collectErrors(page);
	await expect(
		page.getByRole("heading", { name: "Agents", exact: true }),
	).toBeVisible();
	await expect(page.getByTestId("no-agent-links")).toBeVisible();
	await expect(page.getByTestId("agent-guide")).toContainText(
		"/api/v1/openapi.json",
	);

	await page.getByRole("button", { name: "Make a link code" }).click();
	const code = (await page.getByTestId("link-code").textContent()) ?? "";
	expect(code).toMatch(/^[2-9A-HJKMNP-TV-Z]{8}$/);

	const { token } = (await call("/agent-token", { username: AGENT })) as {
		token: string;
	};
	const linked = await page.request.post("/api/v1/agent-link", {
		headers: { authorization: `Bearer ${token}` },
		data: { code },
	});
	expect(linked.status()).toBe(200);

	// The link publishes to the Shopper, so the open page shows it.
	const row = page.getByTestId("agent-link-row");
	await expect(row).toHaveCount(1);
	await expect(row).toContainText(AGENT);

	await row.getByRole("button", { name: "Unlink" }).click();
	await expect(page.getByTestId("no-agent-links")).toBeVisible();
	const me = await page.request.get("/api/v1/me", {
		headers: { authorization: `Bearer ${token}` },
	});
	expect(((await me.json()) as { linked: boolean }).linked).toBe(false);
	expect(errors).toEqual([]);
});
