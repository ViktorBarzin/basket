import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
	normaliseView,
	parseViewLenient,
	stableJson,
	type ViewInput,
	ViewSchema,
	viewShape,
} from "./view";

const parse = (input: ViewInput) => ViewSchema.parse(input);
const norm = (input: ViewInput) => normaliseView(parse(input));

describe("ViewSchema", () => {
	test("explore.filters: every filter parses alone and in any mix", () => {
		const filters: ViewInput = {
			countries: ["GB"],
			chains: ["gb-tesco", "gb-aldi"],
			stores: ["9b2f6c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f"],
			categories: ["dairy-eggs"],
			types: ["butter-250g"],
			brands: ["Lurpak"],
			kinds: ["promo", "card"],
			sources: ["tesco-xapi"],
			sourceKinds: ["online"],
			q: "milk",
			when: { from: "2026-12-15", to: "2026-12-21" },
			stale: "exclude",
		};
		for (const [key, value] of Object.entries(filters))
			expect(
				ViewSchema.safeParse({ show: "prices", [key]: value }).success,
			).toBe(true);
		expect(ViewSchema.safeParse({ show: "prices", ...filters }).success).toBe(
			true,
		);
		expect(ViewSchema.safeParse({ chains: ["tesco"] }).success).toBe(false);
	});

	test("explore.view-in-link: parse, normalise and serialise round-trip to the same View", () => {
		const view = norm({
			show: "groups",
			countries: ["GB"],
			categories: ["dairy-eggs"],
			kinds: ["promo"],
			when: { from: "2026-12-15", to: "2026-12-21" },
			groupBy: ["chain"],
		});
		const again = normaliseView(
			ViewSchema.parse(JSON.parse(JSON.stringify(view))),
		);
		expect(again).toEqual(view);
		expect(stableJson(again)).toBe(stableJson(view));
	});

	test("explore.view-in-link: two links that differ only in array order normalise equal", () => {
		const a = norm({
			show: "prices",
			countries: ["GB"],
			chains: ["gb-tesco", "gb-aldi", "gb-tesco"],
			kinds: ["card", "promo"],
		});
		const b = norm({
			show: "prices",
			countries: ["GB"],
			chains: ["gb-aldi", "gb-tesco"],
			kinds: ["promo", "card"],
		});
		expect(a).toEqual(b);
	});

	test("explore.view-in-link: a lenient parse drops a bad key to its default and lists it in ignored", () => {
		const { view, ignored } = parseViewLenient({
			show: "prices",
			pageSize: 9000,
			chains: ["gb-tesco"],
			colour: "red",
		});
		expect(view.pageSize).toBe(100);
		expect(view.chains).toEqual(["gb-tesco"]);
		expect(ignored.sort()).toEqual(["colour", "pageSize"]);
		const groups = parseViewLenient({ show: "groups" });
		expect(groups.view.show).toBe("prices");
		expect(groups.ignored).toEqual(["show"]);
	});

	test("explore.no-cross-country-sums: with two Countries in scope, country is first in groupBy and sort", () => {
		const groups = norm({ show: "groups", groupBy: ["chain"] });
		expect(groups.groupBy).toEqual(["country", "chain"]);
		expect(groups.sort?.[0]).toEqual({ by: "country", dir: "asc" });
		const both = norm({
			show: "pivot",
			countries: ["GB", "BG"],
			pivot: { rows: "category", cols: "kind" },
		});
		expect(both.sort?.[0]).toEqual({ by: "country", dir: "asc" });
		const one = norm({ show: "groups", countries: ["GB"], groupBy: ["chain"] });
		expect(one.groupBy).toEqual(["chain"]);
	});

	test("explore.filters: the refinements refuse what a show cannot answer", () => {
		const bad: ViewInput[] = [
			{ show: "groups" },
			{ show: "pivot" },
			{ show: "pivot", pivot: { rows: "chain", cols: "chain" } },
			{ show: "index" },
			{ show: "index", countries: ["GB", "BG"] },
			{ show: "prices", when: { from: "2026-12-21", to: "2026-12-01" } },
			{ show: "prices", when: { from: "2025-01-01", to: "2026-12-01" } },
			{ show: "prices", sort: [{ by: "rank", dir: "asc" }] },
		];
		for (const input of bad)
			expect(ViewSchema.safeParse(input).success).toBe(false);
		expect(
			ViewSchema.safeParse({ show: "index", countries: ["GB"] }).success,
		).toBe(true);
	});

	test("explore.view-in-link: keys that do not apply to show are dropped", () => {
		const view = norm({
			show: "prices",
			countries: ["GB"],
			groupBy: ["chain"],
			cards: true,
			day: "2026-12-21",
		});
		expect(view.groupBy).toBeUndefined();
		expect(view.day).toBeUndefined();
		expect(view.cards).toBe(false);
		expect(view.sort).toEqual([{ by: "unitPrice", dir: "asc" }]);
	});

	test("agent.self-describing: a malformed Chain key or slug says where the valid keys are", () => {
		const chain = ViewSchema.safeParse({ show: "prices", chains: ["tesco"] });
		expect(chain.success).toBe(false);
		expect(chain.error?.issues[0]?.message).toContain("GET /api/v1/catalog");
		const slug = ViewSchema.safeParse({
			show: "prices",
			categories: ["Dairy"],
		});
		expect(slug.error?.issues[0]?.message).toContain("GET /api/v1/catalog");
	});

	test("agent.self-describing: z.toJSONSchema describes ViewSchema with every field's description", () => {
		const schema = z.toJSONSchema(ViewSchema, { io: "input" }) as {
			properties: Record<string, { description?: string }>;
		};
		for (const key of Object.keys(viewShape))
			expect(schema.properties[key]?.description ?? "").not.toBe("");
	});
});
