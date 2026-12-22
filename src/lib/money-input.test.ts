import { describe, expect, test } from "bun:test";

import { minorText, parseMinor } from "./money-input";

describe("money input", () => {
	test("receipt.shopper-confirms: typed amounts read as minor units in either decimal mark", () => {
		expect(parseMinor("1.75")).toBe(175);
		expect(parseMinor("1,75")).toBe(175);
		expect(parseMinor(" -0.30 ")).toBe(-30);
		expect(parseMinor("2")).toBe(200);
		expect(parseMinor("0.1")).toBe(10);
	});

	test("text that is not an amount gives null", () => {
		expect(parseMinor("")).toBeNull();
		expect(parseMinor("abc")).toBeNull();
		expect(parseMinor("1.234")).toBeNull();
	});

	test("minor units print with two decimals", () => {
		expect(minorText(175)).toBe("1.75");
		expect(minorText(-30)).toBe("-0.30");
	});
});
