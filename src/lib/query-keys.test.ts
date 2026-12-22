import { describe, expect, test } from "bun:test";

import {
	agentKeys,
	categoryKeys,
	dueKeys,
	exploreKeys,
	indexKeys,
	pinKeys,
	priceKeys,
	splitKeys,
	storeKeys,
} from "./query-keys";

describe("query keys", () => {
	test("explore.view-in-link: exploreKeys.view(view) sits under priceKeys.all", () => {
		const key = exploreKeys.view({ show: "prices" });
		expect(key.slice(0, priceKeys.all.length)).toEqual([...priceKeys.all]);
		expect(key).toEqual(["prices", "explore", { show: "prices" }]);
	});

	test('index.per-chain-per-category: indexKeys.all is ["prices", "index"]', () => {
		expect([...indexKeys.all]).toEqual(["prices", "index"]);
	});

	test("category.every-type-has-one: categoryKeys and agentKeys exist", () => {
		expect([...categoryKeys.all]).toEqual(["categories"]);
		expect([...agentKeys.all]).toEqual(["agents"]);
	});

	test("split.lowest-total: a Due list write (dueKeys.all) also refreshes an open Split", () => {
		const key = splitKeys.trip("t1");
		expect(key.slice(0, dueKeys.all.length)).toEqual([...dueKeys.all]);
		expect(key.slice(0, splitKeys.all.length)).toEqual([...splitKeys.all]);
	});

	test("split.pinned-brand: a pin write (dueKeys.all) refreshes the brand lists; storeKeys stand alone", () => {
		const brands = pinKeys.brands("type", "GB");
		expect(brands.slice(0, dueKeys.all.length)).toEqual([...dueKeys.all]);
		expect([...storeKeys.all]).toEqual(["stores"]);
		expect(storeKeys.mine("GB").slice(0, 1)).toEqual(["stores"]);
	});
});
