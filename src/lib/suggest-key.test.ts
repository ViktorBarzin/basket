import { describe, expect, test } from "bun:test";

import { suggestKey } from "./suggest-key";

const categories = ["bakery", "dairy-eggs", "drinks", "fruit-veg", "other"];

describe("suggestKey", () => {
	test("explore.view-in-link: a key that starts a real key suggests it", () => {
		expect(suggestKey("dairy", categories)).toBe("dairy-eggs");
	});

	test("explore.view-in-link: a key inside a real key suggests the shortest match", () => {
		expect(suggestKey("tesco", ["gb-tesco", "gb-tesco-express"])).toBe(
			"gb-tesco",
		);
	});

	test("explore.view-in-link: a typo suggests the nearest key", () => {
		expect(suggestKey("gb-tecso", ["gb-tesco", "gb-aldi", "gb-asda"])).toBe(
			"gb-tesco",
		);
		expect(suggestKey("Bakery", categories)).toBe("bakery");
	});

	test("explore.view-in-link: a key like nothing suggests nothing", () => {
		expect(suggestKey("zzzz-qqqq", categories)).toBeNull();
		expect(suggestKey("dairy", [])).toBeNull();
	});
});
