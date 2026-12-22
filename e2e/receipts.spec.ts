import { type Browser, expect, type Page, test } from "@playwright/test";

import { call } from "./fixtures";
import {
	LONG_PHOTO,
	newShopper,
	PHOTO,
	RECEIPT_URL,
	sendReceipt,
} from "./shoppers";

/** A new Shopper per test: same-photo and duplicate checks are per Shopper. */
function shopper(browser: Browser, path = "/receipts") {
	return newShopper(browser, "receipts", path);
}

/** Picks the first Store offered, or adds one with a name no read resembles. */
async function setStore(page: Page): Promise<void> {
	const candidate = page.getByTestId("store-candidate").first();
	if (await candidate.isVisible()) {
		await candidate.click();
	} else {
		await page.getByTestId("store-name").fill("Corner of Brick Lane");
		await page.getByTestId("save-store").click();
	}
	await expect(page.getByTestId("receipt-store")).toBeVisible();
}

async function waitForMatch(page: Page): Promise<void> {
	await expect(page.getByTestId("match-source").first()).toBeVisible({
		timeout: 15_000,
	});
}

test("receipt.photo-upload: a Shopper uploads a photo and sees tiles upload", async ({
	browser,
}) => {
	const { page, errors } = await shopper(browser);
	await page.getByRole("link", { name: "Add a Receipt" }).click();
	await expect(page).toHaveURL(/\/receipts\/new$/);
	await call("/receipt-fixture", { name: "read-tesco.json" });
	await page.getByTestId("photo-choose").setInputFiles(PHOTO);
	await expect(page.getByTestId("tile")).toHaveCount(1);
	await expect(page.getByTestId("tile")).toHaveAttribute("data-state", "done");
	await expect(page.getByTestId("upload-progress")).toHaveText(
		"1 of 1 parts uploaded",
	);
	await page.getByTestId("read-receipt").click();
	await page.waitForURL(RECEIPT_URL);
	// The stored photo comes back from the bucket (receipt.keeps-photo).
	const tile = page.getByTestId("receipt-tile").first();
	await expect(tile).toHaveAttribute("src", /\/api\/receipts\/.+\/tiles\/0$/);
	expect(errors).toEqual([]);
});

test("receipt.photo-upload: the long photo uploads as more than one tile", async ({
	browser,
}) => {
	const { page } = await shopper(browser, "/receipts/new");
	await page.getByTestId("photo-choose").setInputFiles(LONG_PHOTO);
	await expect(
		page.locator('[data-testid="tile"][data-state="done"]'),
	).not.toHaveCount(0);
	await expect(
		page.locator('[data-testid="tile"]:not([data-state="done"])'),
	).toHaveCount(0);
	expect(await page.getByTestId("tile").count()).toBeGreaterThan(1);
});

test("receipt.reads-lines: the review page shows Store, date, total and every line", async ({
	browser,
}) => {
	const { page, errors } = await shopper(browser);
	await sendReceipt(page, PHOTO, "read-tesco.json");
	await expect(page.getByTestId("receipt-title")).toHaveText("Tesco");
	await expect(page.getByTestId("store-picker")).toContainText(
		"Tesco Express, 12 Example Road, London E1 1AA",
	);
	await expect(page.getByTestId("receipt-date")).toHaveValue(/^2026-12-20T/);
	await expect(page.getByTestId("receipt-total")).toHaveText("£4.35");
	const lines = page.getByTestId("receipt-lines").getByTestId("receipt-line");
	await expect(lines.getByTestId("line-name-text")).toHaveText([
		"TESCO SEMI SKIM MILK 4PT",
		"TESCO WHITE BREAD 800G",
		"BAKERY SOURDOUGH",
	]);
	await expect(lines.getByTestId("line-amount-text")).toHaveText([
		"£1.75",
		"£1.40",
		"£1.20",
	]);
	await expect(page.getByTestId("total-difference")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("receipt.shopper-confirms: an edited line keeps its edit after reload", async ({
	browser,
}) => {
	const { page, sub } = await shopper(browser);
	const { receiptId } = (await call("/seed-receipt", { sub })) as {
		receiptId: string;
	};
	await page.goto(`/receipts/${receiptId}`);
	const line = page.getByTestId("receipt-line").first();
	await line.getByTestId("line-edit").click();
	await line.getByTestId("line-name").fill("TESCO SEMI SKIMMED MILK 4PT");
	await line.getByTestId("line-amount").fill("1.85");
	await line.getByTestId("line-save").click();
	await expect(line.getByTestId("line-editor")).toHaveCount(0);
	await page.reload();
	const saved = page.getByTestId("receipt-line").first();
	await expect(saved.getByTestId("line-name-text")).toHaveText(
		"TESCO SEMI SKIMMED MILK 4PT",
	);
	await expect(saved.getByTestId("line-amount-text")).toHaveText("£1.85");
	await expect(saved).toContainText("edited");
	// The lines now miss the total by 0.10, and the page says so.
	await expect(page.getByTestId("total-difference")).toContainText("£0.10");
});

test("receipt.shopper-confirms: a line is added and deleted", async ({
	browser,
}) => {
	const { page, sub } = await shopper(browser);
	const { receiptId } = (await call("/seed-receipt", { sub })) as {
		receiptId: string;
	};
	await page.goto(`/receipts/${receiptId}`);
	await page.getByTestId("add-line").click();
	const editor = page.getByTestId("line-editor");
	await editor.getByTestId("line-name").fill("CARRIER BAG");
	await editor.getByTestId("line-amount").fill("0.10");
	await editor.getByTestId("line-save").click();
	const lines = page.getByTestId("receipt-line");
	await expect(lines).toHaveCount(2);
	await lines.nth(1).getByTestId("line-edit").click();
	await lines.nth(1).getByTestId("line-delete").click();
	await expect(lines).toHaveCount(1);
});

test("receipt.total-check: total-difference shows 0.40", async ({
	browser,
}) => {
	const { page } = await shopper(browser);
	await sendReceipt(page, PHOTO, "read-total-off.json");
	await expect(page.getByTestId("total-difference")).toContainText(
		"£0.40 off the total",
	);
	await page.goto("/receipts");
	await expect(
		page.getByTestId("receipt-row").first().getByTestId("check-total"),
	).toHaveText("check total");
});

test("receipt.unreadable-said: unreadable-part names the part and asks for a new photo", async ({
	browser,
}) => {
	const { page } = await shopper(browser);
	await sendReceipt(page, PHOTO, "read-unreadable.json");
	await expect(page.getByTestId("receipt-status")).toHaveText(
		"Part unreadable",
	);
	await expect(page.getByTestId("unreadable-part")).toContainText(
		"bottom third, after line 2: blurred",
	);
	// Only the lines the answer gave, none guessed.
	await expect(page.getByTestId("receipt-line")).toHaveCount(2);
	await page.getByTestId("new-photo").click();
	await expect(page).toHaveURL(/\/receipts\/new\?receipt=/);
	await expect(
		page.getByText("Add a new photo of this Receipt."),
	).toBeVisible();
});

test("receipt.shopper-confirms: an unknown Store must be picked or added, then the Shopper confirms and sees Confirmed", async ({
	browser,
}) => {
	const { page, errors } = await shopper(browser);
	await sendReceipt(page, PHOTO, "read-tesco.json");
	await waitForMatch(page);
	await expect(page.getByTestId("confirm-needs")).toContainText(
		"pick the Store",
	);
	await expect(page.getByTestId("confirm-receipt")).toBeDisabled();
	await setStore(page);
	await expect(page.getByTestId("confirm-needs")).toHaveCount(0);
	await page.getByTestId("confirm-receipt").click();
	await expect(page.getByTestId("receipt-confirmed")).toBeVisible();
	await expect(page.getByTestId("receipt-status")).toHaveText("Confirmed");
	expect(errors).toEqual([]);
});

test("receipt.no-duplicates: a second photo of the same Receipt ends duplicate and links to the first", async ({
	browser,
}) => {
	const { page } = await shopper(browser);
	const first = await sendReceipt(page, PHOTO, "read-tesco.json");
	await waitForMatch(page);
	await setStore(page);
	await page.getByTestId("confirm-receipt").click();
	await expect(page.getByTestId("receipt-confirmed")).toBeVisible();

	await sendReceipt(page, LONG_PHOTO, "read-tesco.json");
	await waitForMatch(page);
	await setStore(page);
	await page.getByTestId("confirm-receipt").click();
	await expect(page.getByTestId("receipt-duplicate")).toBeVisible();
	await expect(page.getByTestId("receipt-status")).toHaveText("Duplicate");
	await page.getByTestId("duplicate-of").click();
	await expect(page).toHaveURL(new RegExp(`/receipts/${first}$`));
});

test("receipt.no-duplicates: the same photo sent twice links to the earlier Receipt", async ({
	browser,
}) => {
	const { page } = await shopper(browser);
	const first = await sendReceipt(page, PHOTO, "read-tesco.json");
	const before = (await call("/claude-calls")) as { read: number };
	await page.goto("/receipts/new");
	await page.getByTestId("photo-choose").setInputFiles(PHOTO);
	await expect(page.getByTestId("tile")).toHaveAttribute("data-state", "done");
	await page.getByTestId("read-receipt").click();
	const notice = page.getByTestId("same-photo");
	await expect(notice).toBeVisible();
	await notice.getByRole("link").click();
	await expect(page).toHaveURL(new RegExp(`/receipts/${first}$`));
	const after = (await call("/claude-calls")) as { read: number };
	expect(after.read).toBe(before.read);
});

test("match.shopper-corrects: the Shopper changes a line's Product type and the change stays after reload", async ({
	browser,
}) => {
	const { page } = await shopper(browser);
	type Calls = { read: number; match: number };
	// Earlier tests' match jobs may still be running: every read has its match.
	await expect
		.poll(async () => {
			const c = (await call("/claude-calls")) as Calls;
			return c.read - c.match;
		})
		.toBe(0);
	const before = (await call("/claude-calls")) as Calls;
	await sendReceipt(page, PHOTO, "read-tesco.json");
	await waitForMatch(page);
	const line = page.getByTestId("receipt-line").first();
	await expect(line.getByTestId("line-type")).toHaveText(
		"semi-skimmed milk, 2 pints",
	);
	await expect(line.getByTestId("match-source")).toHaveText(
		"matched by Claude",
	);
	await line.getByTestId("line-type").click();
	await line.getByTestId("type-search").fill("whole milk");
	await line
		.getByTestId("type-option")
		.filter({ hasText: "whole milk, 2 pints" })
		.click();
	await expect(line.getByTestId("match-source")).toHaveText("changed by you");
	await page.reload();
	const saved = page.getByTestId("receipt-line").first();
	await expect(saved.getByTestId("line-type")).toHaveText(
		"whole milk, 2 pints",
	);
	await expect(saved.getByTestId("match-source")).toHaveText("changed by you");
	// One read and one match: two Claude calls for the Receipt.
	const after = (await call("/claude-calls")) as Calls;
	expect(after.read - before.read + (after.match - before.match)).toBe(2);
});
