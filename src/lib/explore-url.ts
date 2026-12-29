/**
 * The View as a page link, an export link and an agent call, and the
 * changes the Explore controls make to a View (contracts/ui.md). Pure and
 * client-safe: the `/explore` page and its tests use it.
 */
import { defaultStringifySearch } from "@tanstack/react-router";

import {
	type CountryCode,
	type FilterKey,
	normaliseView,
	type Show,
	SORT_KEYS_BY_SHOW,
	type SortItem,
	type SortKey,
	stableJson,
	type View,
	type ViewField,
	viewDefaults,
	viewShape,
} from "./view";

const VIEW_KEYS = Object.keys(viewShape);

/**
 * Only the View's keys, with every absent key set to undefined. The router
 * keeps the link's raw keys next to what `validateSearch` returns, so a key
 * the lenient parse dropped must be overwritten, and one that is not a View
 * key must never reach the strict server parse.
 */
export function onlyViewKeys(search: View): View {
	const source: Record<string, unknown> = search;
	const out: Record<string, unknown> = {};
	for (const key of VIEW_KEYS)
		if (source[key] !== undefined) out[key] = source[key];
	return out as View;
}

/** The View with every other View key present and undefined, for `validateSearch`. */
export function fullViewKeys(view: View): View {
	const out: Record<string, unknown> = Object.fromEntries(
		VIEW_KEYS.map((k) => [k, undefined]),
	);
	return { ...out, ...onlyViewKeys(view) } as View;
}

/** The View's keys as the link carries them: keys at their default left out. */
export function viewSearch(view: View): Partial<View> {
	const defaults: Record<string, unknown> = viewDefaults;
	const out: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(view)) {
		if (value === undefined) continue;
		if (key in defaults && stableJson(defaults[key]) === stableJson(value))
			continue;
		out[key] = value;
	}
	return out as Partial<View>;
}

/** The full `/explore` link of a View, as the router writes it. */
export function exploreHref(origin: string, view: View): string {
	return `${origin}/explore${defaultStringifySearch(viewSearch(view))}`;
}

/** The View an export or an agent asks for: every row, so no page. */
function withoutPage(view: View): Partial<View> {
	const { cursor: _cursor, pageSize: _pageSize, ...rest } = viewSearch(view);
	return rest;
}

/** `/api/v1/export.csv` for a View: the same rows as the table, every page. */
export function exportHref(view: View): string {
	return `/api/v1/export.csv?view=${encodeURIComponent(JSON.stringify(withoutPage(view)))}`;
}

const INDEX_TOOL_KEYS = [
	"countries",
	"chains",
	"stores",
	"categories",
	"day",
	"cards",
	"minCoverage",
	"sort",
	"pageSize",
	"cursor",
] as const;

/** The same View as an agent would send it: a curl call and an MCP tool call. */
export function agentCall(
	origin: string,
	view: View,
): {
	curl: string;
	mcp: { name: "query_prices" | "get_price_index"; arguments: object };
} {
	const body = withoutPage(view);
	const curl = `curl -s -X POST ${origin}/api/v1/query \\\n  -H "authorization: Bearer $BASKET_TOKEN" \\\n  -H "content-type: application/json" \\\n  -d '${JSON.stringify(body)}'`;
	if (view.show !== "index")
		return { curl, mcp: { name: "query_prices", arguments: body } };
	const source: Record<string, unknown> = body;
	const args: Record<string, unknown> = {};
	for (const key of INDEX_TOOL_KEYS)
		if (source[key] !== undefined) args[key] = source[key];
	return { curl, mcp: { name: "get_price_index", arguments: args } };
}

/** The View with one filter back at its default (the empty-view button). */
export function clearFilter(view: View, key: FilterKey): View {
	const next: View = { ...view };
	delete next.cursor;
	switch (key) {
		case "when":
			next.when = "current";
			return next;
		case "stale":
			next.stale = "include";
			return next;
		case "suspect":
			next.suspect = "exclude";
			return next;
		case "countries":
			delete next.countries;
			// The index needs one Country; without one the Prices table shows.
			return next.show === "index" ? switchShow(next, "prices", "GB") : next;
		default:
			delete next[key];
			return next;
	}
}

/** Sort by `by`: the current first key flips, any other sorts ascending. */
export function sortBy(view: View, by: SortKey): View {
	// With no sort in the link, the default sort is the current one.
	const first = activeSort(normaliseView(view));
	const dir = first?.by === by && first.dir === "asc" ? "desc" : "asc";
	const next: View = { ...view, sort: [{ by, dir }] };
	delete next.cursor;
	return next;
}

/**
 * Whether unit prices side by side along these fields compare one item:
 * each row holds one Product type (or Product), or the filter names just
 * one type. A Category's or a Chain's lowest unit price mixes Product types
 * (yoghurt against cheddar), so the page marks no lowest there.
 */
export function likeForLike(fields: readonly ViewField[], view: View): boolean {
	return (
		fields.includes("type") ||
		fields.includes("product") ||
		view.types?.length === 1
	);
}

/** The first sort key that is not the forced Country key, for header arrows. */
export function activeSort(view: View): SortItem | undefined {
	return view.sort?.find((s) => s.by !== "country");
}

/**
 * Another tab: fills what that `show` needs (one Country for the index,
 * group fields, a pivot) and keeps only the sort keys it accepts.
 */
export function switchShow(
	view: View,
	show: Show,
	fallbackCountry: CountryCode,
): View {
	const next: View = { ...view, show };
	delete next.cursor;
	if (show === "index" && next.countries?.length !== 1)
		next.countries = [next.countries?.[0] ?? fallbackCountry];
	if (show === "groups" && !next.groupBy) next.groupBy = ["chain"];
	// Product types as rows: each row compares one item across Chains.
	if (show === "pivot" && !next.pivot)
		next.pivot = { rows: "type", cols: "chain", value: "min" };
	const allowed: readonly string[] = SORT_KEYS_BY_SHOW[show];
	const sort = next.sort?.filter((s) => allowed.includes(s.by));
	if (sort && sort.length > 0) next.sort = sort;
	else delete next.sort;
	return next;
}
