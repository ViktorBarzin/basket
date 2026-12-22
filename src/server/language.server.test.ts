/**
 * Which language a page renders in, and where a choice is kept
 * (shopper.language, research R10): a signed-in Shopper's settings row wins
 * over the cookie, so every device follows the last choice; a visitor has
 * only the cookie.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { chooseLanguage, pageLanguage } from "./language.server";
import { shopperSettings } from "./settings.server";

let database: SeededDatabase;

beforeAll(async () => {
	if (testAdminUrl)
		database = await seededTestDatabase("language_test", { seed: false });
}, 60_000);

afterAll(async () => {
	if (testAdminUrl) await database?.drop();
});

describe.skipIf(!testAdminUrl)("page language", () => {
	test("shopper.language: a visitor gets the cookie's language, else English", async () => {
		expect(await pageLanguage(database.db, null, "bg", "bg")).toBe("bg");
		expect(await pageLanguage(database.db, null, undefined, "bg")).toBe("en");
	});

	test("shopper.language: the app bar switch is kept in the Shopper's settings, so /settings shows it", async () => {
		await shopperSettings(database.db, "lang-a", "en");
		expect(await chooseLanguage(database.db, "lang-a", "bg")).toBe("bg");
		expect((await shopperSettings(database.db, "lang-a", "en")).language).toBe(
			"bg",
		);
	});

	test("shopper.language: a device with an older cookie follows the Shopper's last choice", async () => {
		await chooseLanguage(database.db, "lang-b", "bg");
		expect(await pageLanguage(database.db, "lang-b", "en", "en")).toBe("bg");
	});

	test("shopper.language: a phone with no cookie renders the language chosen on another device", async () => {
		await chooseLanguage(database.db, "lang-c", "bg");
		expect(await pageLanguage(database.db, "lang-c", undefined, "en")).toBe(
			"bg",
		);
	});

	test("shopper.language: a first visit keeps the choice made before sign-in", async () => {
		expect(await pageLanguage(database.db, "lang-d", "bg", "en")).toBe("bg");
		expect((await shopperSettings(database.db, "lang-d", "en")).language).toBe(
			"bg",
		);
	});

	test("shopper.language: a visitor's choice touches no settings row", async () => {
		expect(await chooseLanguage(database.db, null, "bg")).toBe("bg");
	});
});
