import { describe, expect, test } from "bun:test";

import { PHOTO_URL_MAX, photoUrl } from "./photo";

describe("photoUrl", () => {
	test("product.photo: keeps an https address as the Source gave it", () => {
		const url =
			"https://digitalcontent.api.tesco.com/v2/media/ghs/abc/def.jpeg?h=225&w=225";
		expect(photoUrl(url)).toBe(url);
		expect(photoUrl("  https://cdn.example.com/a.png  ")).toBe(
			"https://cdn.example.com/a.png",
		);
	});

	test("product.photo: refuses http, data, javascript and relative addresses", () => {
		expect(photoUrl("http://cdn.example.com/a.png")).toBeNull();
		expect(photoUrl("data:image/png;base64,AAAA")).toBeNull();
		expect(photoUrl("javascript:alert(1)")).toBeNull();
		expect(photoUrl("//cdn.example.com/a.png")).toBeNull();
		expect(photoUrl("/media/a.png")).toBeNull();
		expect(photoUrl("https://")).toBeNull();
		expect(photoUrl("not a url")).toBeNull();
	});

	test("product.photo: refuses an address longer than 1,000 characters", () => {
		expect(PHOTO_URL_MAX).toBe(1000);
		const base = "https://cdn.example.com/";
		const atLimit = base + "a".repeat(PHOTO_URL_MAX - base.length);
		expect(photoUrl(atLimit)).toBe(atLimit);
		expect(photoUrl(`${atLimit}a`)).toBeNull();
	});

	test("product.photo: anything that is not a string is no photo", () => {
		expect(photoUrl(undefined)).toBeNull();
		expect(photoUrl(null)).toBeNull();
		expect(photoUrl("")).toBeNull();
		expect(photoUrl(42)).toBeNull();
		expect(photoUrl({ url: "https://cdn.example.com/a.png" })).toBeNull();
	});
});
