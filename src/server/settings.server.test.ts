/**
 * The Shopper's settings row (data-model.md `shopper_settings.language`,
 * research R10): made on the first visit from Accept-Language, kept after.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	languageFromHeader,
	setLanguage,
	shopperSettings,
} from "./settings.server";

let database: SeededDatabase;

beforeAll(async () => {
	if (testAdminUrl)
		database = await seededTestDatabase("settings_test", { seed: false });
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

describe("languageFromHeader", () => {
	test("picks bg when Bulgarian comes before English", () => {
		expect(languageFromHeader("bg-BG,bg;q=0.9,en;q=0.8")).toBe("bg");
		expect(languageFromHeader("en-GB,en;q=0.9,bg;q=0.5")).toBe("en");
		expect(languageFromHeader(null)).toBe("en");
		expect(languageFromHeader("fr-FR")).toBe("en");
	});
});

describe.skipIf(!testAdminUrl)("shopper_settings", () => {
	test("shopper.language: a first visit with Accept-Language bg stores bg", async () => {
		const s = await shopperSettings(database.db, "set-a", "bg,en;q=0.5");
		expect(s.language).toBe("bg");
	});

	test("shopper.language: a first visit with no Accept-Language stores en", async () => {
		const s = await shopperSettings(database.db, "set-b", null);
		expect(s.language).toBe("en");
	});

	test("shopper.language: a second visit keeps the stored value, and a choice replaces it", async () => {
		await shopperSettings(database.db, "set-c", "bg");
		expect((await shopperSettings(database.db, "set-c", "en")).language).toBe(
			"bg",
		);
		await setLanguage(database.db, "set-c", "en");
		expect((await shopperSettings(database.db, "set-c", "bg")).language).toBe(
			"en",
		);
	});
});
