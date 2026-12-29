import { describe, expect, test } from "bun:test";

import { shortDate, shortDateTime } from "./format";

/**
 * The server (Bun) and the browser render the same timestamp, and React
 * fails hydration when the two texts differ. Bun 1.5's ICU 79 adds " ч."
 * and a trailing dot to Bulgarian times that Chromium's ICU 78 does not,
 * so the expected strings here are the browser's.
 */
describe("shortDateTime", () => {
	test("Bulgarian: day.month, hours:minutes in the Country's zone", () => {
		expect(shortDateTime("2026-12-27T12:00:00Z", "GB", "bg")).toBe(
			"27.12, 12:00",
		);
		expect(shortDateTime("2026-01-05T07:05:00Z", "BG", "bg")).toBe(
			"5.01, 09:05",
		);
	});

	test("English: day month, hours:minutes in the Country's zone", () => {
		expect(shortDateTime("2026-12-27T23:59:00Z", "GB", "en")).toBe(
			"27 Dec, 23:59",
		);
		expect(shortDateTime("2026-06-15T12:00:00Z", "BG", "en")).toBe(
			"15 Jun, 15:00",
		);
	});

	test("no timestamp gives no text", () => {
		expect(shortDateTime(null, "GB", "en")).toBe("");
	});
});

describe("shortDate", () => {
	test("Bulgarian: day.month", () => {
		expect(shortDate("2026-12-21", "bg")).toBe("21.12");
	});

	test("English: day month", () => {
		expect(shortDate("2026-12-21T10:00:00Z", "en")).toBe("21 Dec");
	});
});
