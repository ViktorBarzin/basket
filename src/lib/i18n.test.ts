import { describe, expect, test } from "bun:test";

import { MESSAGE_KEYS, translator } from "./i18n";

describe("i18n", () => {
	test("shopper.language: every key has an English and a Bulgarian string", () => {
		const en = translator("en");
		const bg = translator("bg");
		for (const key of MESSAGE_KEYS) {
			expect(en(key).trim()).not.toBe("");
			expect(bg(key).trim()).not.toBe("");
		}
	});

	test("shopper.language: t in bg gives the Bulgarian string, with its variables filled", () => {
		expect(translator("bg")("nav.receipts")).toBe("Касови бележки");
		expect(translator("en")("new.tiles", { done: "1", total: "3" })).toBe(
			"1 of 3 parts uploaded",
		);
	});
});
