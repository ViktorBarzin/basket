import { describe, expect, test } from "bun:test";

import {
	agentKeys,
	categoryKeys,
	exploreKeys,
	indexKeys,
	priceKeys,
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
});
