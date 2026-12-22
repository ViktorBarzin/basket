import { describe, expect, test } from "bun:test";
import { defaultParseSearch } from "@tanstack/react-router";

import {
	agentCall,
	clearFilter,
	exploreHref,
	exportHref,
	fullViewKeys,
	likeForLike,
	onlyViewKeys,
	sortBy,
	switchShow,
	viewSearch,
} from "./explore-url";
import { normaliseView, parseViewLenient, type View, ViewSchema } from "./view";

const question4: View = ViewSchema.parse({
	show: "groups",
	countries: ["GB"],
	categories: ["dairy-eggs"],
	kinds: ["promo"],
	when: { from: "2026-12-15", to: "2026-12-21" },
	groupBy: ["chain"],
	sort: [{ by: "min", dir: "asc" }],
});

function fromHref(href: string): View {
	const url = new URL(href);
	expect(url.pathname).toBe("/explore");
	const parsed = parseViewLenient(defaultParseSearch(url.search));
	expect(parsed.ignored).toEqual([]);
	return parsed.view;
}

describe("explore link", () => {
	test("explore.view-in-link: a View written to a link and parsed back is the same View", () => {
		const href = exploreHref("https://basket.example", question4);
		expect(normaliseView(fromHref(href))).toEqual(normaliseView(question4));
	});

	test("explore.view-in-link: keys at their default stay out of the link", () => {
		const search = viewSearch(
			ViewSchema.parse({ show: "index", countries: ["GB"] }),
		);
		expect(search).toEqual({ countries: ["GB"] });
		const href = exploreHref("https://basket.example", question4);
		expect(href).not.toContain("pageSize");
		expect(href).not.toContain("stale");
	});

	test("explore.export: the export link carries the View without its page", () => {
		const href = exportHref({ ...question4, cursor: "abc", pageSize: 20 });
		const url = new URL(href, "https://basket.example");
		expect(url.pathname).toBe("/api/v1/export.csv");
		const view = JSON.parse(url.searchParams.get("view") ?? "{}");
		expect(view.cursor).toBeUndefined();
		expect(view.pageSize).toBeUndefined();
		expect(ViewSchema.parse(view)).toEqual(question4);
	});

	test("agent.same-queries: the agent call sends the same View as the page", () => {
		const call = agentCall("https://basket.example", question4);
		const body = /-d '(.+)'$/s.exec(call.curl)?.[1] ?? "";
		expect(ViewSchema.parse(JSON.parse(body))).toEqual(question4);
		expect(call.curl).toContain("https://basket.example/api/v1/query");
		expect(call.mcp.name).toBe("query_prices");
		expect(ViewSchema.parse(call.mcp.arguments)).toEqual(question4);
		const index = agentCall(
			"https://basket.example",
			ViewSchema.parse({ show: "index", countries: ["GB"] }),
		);
		expect(index.mcp.name).toBe("get_price_index");
		expect(ViewSchema.parse({ ...index.mcp.arguments, show: "index" })).toEqual(
			ViewSchema.parse({ show: "index", countries: ["GB"] }),
		);
	});
});

describe("router search", () => {
	test("explore.view-in-link: keys that are not View keys never reach the View", () => {
		const raw = { ...question4, colour: "red" } as View;
		expect(onlyViewKeys(raw)).toEqual(question4);
		const full = fullViewKeys(question4);
		expect("chains" in full && full.chains === undefined).toBe(true);
		expect({ ...{ chains: ["gb-tesco"] }, ...full }.chains).toBeUndefined();
	});
});

describe("changing a View", () => {
	test("explore.filters: clearing the filter that emptied a view removes only that filter", () => {
		const cleared = clearFilter(question4, "kinds");
		expect(cleared.kinds).toBeUndefined();
		expect(cleared.categories).toEqual(["dairy-eggs"]);
		expect(clearFilter(question4, "when").when).toBe("current");
		expect(clearFilter({ ...question4, stale: "only" }, "stale").stale).toBe(
			"include",
		);
	});

	test("explore.group-and-sort: sorting by the first sort key flips it, any other key sorts ascending", () => {
		expect(sortBy(question4, "min").sort).toEqual([{ by: "min", dir: "desc" }]);
		expect(sortBy(question4, "count").sort).toEqual([
			{ by: "count", dir: "asc" },
		]);
		expect(sortBy({ ...question4, cursor: "x" }, "max").cursor).toBeUndefined();
		// No sort in the link: Groups sort by min ascending, so min flips.
		const { sort: _, ...unsorted } = question4;
		expect(sortBy(unsorted, "min").sort).toEqual([{ by: "min", dir: "desc" }]);
	});

	test("explore.pivot: switching to Pivot gives rows and columns that differ", () => {
		const pivot = switchShow(question4, "pivot", "GB");
		expect(ViewSchema.safeParse(pivot).success).toBe(true);
		expect(pivot.pivot?.rows).not.toBe(pivot.pivot?.cols);
		// A sort key Groups has and Pivot lacks is dropped.
		expect(pivot.sort).toBeUndefined();
	});

	test("explore.pivot: the default Pivot compares one Product type across Chains", () => {
		const pivot = switchShow(question4, "pivot", "GB");
		expect(pivot.pivot).toEqual({ rows: "type", cols: "chain", value: "min" });
	});

	test("explore.pivot: a lowest unit price is a fair comparison only within one Product type", () => {
		// Rows of Product types (or Products): each row is one item across Chains.
		expect(likeForLike(["type"], question4)).toBe(true);
		expect(likeForLike(["country", "product"], question4)).toBe(true);
		// A Category or Chain row mixes yoghurt with cheddar.
		expect(likeForLike(["category"], question4)).toBe(false);
		expect(likeForLike(["chain"], question4)).toBe(false);
		// One Product type in the filter: every cell holds that type.
		expect(
			likeForLike(["chain"], { ...question4, types: ["butter-250g"] }),
		).toBe(true);
	});

	test("index.per-chain-per-category: switching to Index keeps exactly one Country", () => {
		const both = ViewSchema.parse({ show: "prices" });
		const index = switchShow(both, "index", "GB");
		expect(index.countries).toEqual(["GB"]);
		expect(ViewSchema.safeParse(index).success).toBe(true);
		const groups = switchShow(both, "groups", "GB");
		expect(groups.groupBy).toEqual(["chain"]);
		expect(ViewSchema.safeParse(groups).success).toBe(true);
	});
});
