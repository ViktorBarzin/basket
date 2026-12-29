/**
 * The View (specs/004-explore/contracts/view.md): one zod schema that the
 * `/explore` search params, the `/api/v1/query` body and the MCP tool input
 * all parse, so the browser and an agent ask the same question
 * (agent.same-queries). Pure, with no server imports: pages use it too.
 *
 * The schema has no `.transform()`, so `z.toJSONSchema` describes it exactly
 * (agent.self-describing). Normalisation is a separate function.
 */
import { z } from "zod";

export const COUNTRIES = ["GB", "BG"] as const;
export const CountryCode = z.enum(COUNTRIES);
export type CountryCode = z.infer<typeof CountryCode>;

export const FIELDS = [
	"country",
	"chain",
	"store",
	"category",
	"type",
	"product",
	"brand",
	"kind",
	"source",
	"sourceKind",
] as const;
export const ViewField = z
	.enum(FIELDS)
	.describe(
		"A field Prices can be grouped or pivoted by: country, chain, store, category, type (Product type), product, brand, kind (shelf, promo, card), source or sourceKind.",
	);
export type ViewField = z.infer<typeof ViewField>;

export const SHOWS = ["index", "prices", "groups", "pivot"] as const;
export type Show = (typeof SHOWS)[number];

/** Sort keys each `show` accepts. */
export const SORT_KEYS_BY_SHOW = {
	index: ["category", "chain", "rank", "total"],
	prices: [...FIELDS, "unitPrice", "amount", "seenFrom", "lastSeen"],
	groups: [...FIELDS, "count", "min", "median", "max"],
	pivot: [...FIELDS, "value", "count"],
} as const satisfies Record<Show, readonly string[]>;

export const SORT_KEYS = [
	...FIELDS,
	"unitPrice",
	"amount",
	"seenFrom",
	"lastSeen",
	"count",
	"min",
	"median",
	"max",
	"total",
	"rank",
	"value",
] as const;
export const SortKey = z
	.enum(SORT_KEYS)
	.describe(
		"A Field, or unitPrice, amount, seenFrom, lastSeen (prices); count, min, median, max (groups); value, count (pivot); total, rank (index).",
	);
export type SortKey = z.infer<typeof SortKey>;

export const Slug = z
	.string()
	.regex(/^[a-z0-9-]{1,60}$/, {
		error:
			"not a slug: lower-case letters, digits and dashes, such as dairy-eggs. GET /api/v1/catalog lists the valid keys",
	})
	.describe("A lower-case slug, such as dairy-eggs.");
export const ChainKey = z
	.string()
	.regex(/^(gb|bg)-[a-z0-9-]{1,60}$/, {
		error:
			"not a Chain key such as gb-tesco. GET /api/v1/catalog lists the valid keys",
	})
	.describe(
		"A Chain key: the Country code in lower case, a dash and the Chain slug, such as gb-tesco.",
	);
export const IsoDate = z.iso.date().describe("A calendar date, YYYY-MM-DD.");

export const PRICE_KINDS = ["shelf", "promo", "card"] as const;
export const SOURCE_KINDS = [
	"in_store",
	"online",
	"leaflet",
	"receipt",
] as const;
export const PIVOT_VALUES = ["min", "median", "max", "count"] as const;

/** The filters an empty answer can name (`emptiedBy`), in the order they are tried. */
export const FILTER_KEYS = [
	"countries",
	"when",
	"chains",
	"stores",
	"categories",
	"types",
	"brands",
	"kinds",
	"sources",
	"sourceKinds",
	"q",
	"stale",
	"suspect",
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

const SortItem = z.object({
	by: SortKey,
	dir: z.enum(["asc", "desc"]).describe("asc: lowest first."),
});
export type SortItem = z.infer<typeof SortItem>;

const DateRange = z
	.object({ from: IsoDate, to: IsoDate })
	.describe(
		"Price intervals that overlap these days, inclusive; at most 400 days.",
	);

/** The View's keys, unrefined, so subsets (the MCP index tool) can pick from it. */
export const viewShape = {
	show: z
		.enum(SHOWS)
		.default("index")
		.describe(
			"What to answer: index (Price index per Category and Chain), prices (one row per Price), groups (count, min, median, max unit price per group) or pivot (two fields as rows and columns).",
		),
	countries: z
		.array(CountryCode)
		.max(2)
		.optional()
		.describe(
			"GB, BG or both. Absent: both. Prices are never summed or ranked across Countries, so with both in scope country becomes the first group, pivot row and sort key.",
		),
	chains: z
		.array(ChainKey)
		.max(50)
		.optional()
		.describe("Chain keys, such as gb-tesco. get_catalog lists them."),
	stores: z
		.array(z.uuid())
		.max(50)
		.optional()
		.describe(
			"Store ids. Chain-wide Prices (most Online prices) count for every Store of their Chain.",
		),
	categories: z
		.array(Slug)
		.max(20)
		.optional()
		.describe("Category slugs, such as dairy-eggs or bakery."),
	types: z
		.array(Slug)
		.max(50)
		.optional()
		.describe("Product type slugs, such as semi-skimmed-milk-2-pints."),
	brands: z
		.array(z.string().min(1).max(80))
		.max(20)
		.optional()
		.describe("Brands, matched without regard to case."),
	kinds: z
		.array(z.enum(PRICE_KINDS))
		.optional()
		.describe(
			"Price kinds: shelf (anyone), promo (a temporary reduction for anyone), card (needs the Chain's Loyalty card).",
		),
	sources: z
		.array(Slug)
		.max(30)
		.optional()
		.describe("Source slugs, such as tesco-xapi or kzp-file."),
	sourceKinds: z
		.array(z.enum(SOURCE_KINDS))
		.optional()
		.describe(
			"in_store (gov file), online (a Chain's shop or a delivery app), leaflet or receipt.",
		),
	q: z
		.string()
		.max(80)
		.optional()
		.describe(
			"Text the Product name, brand or Product type name contains, in Bulgarian or English.",
		),
	when: z
		.union([z.literal("current"), DateRange])
		.default("current")
		.describe(
			'"current": the Prices current today in each Country. Or {from, to}: every Price interval that overlaps those days.',
		),
	day: IsoDate.optional().describe(
		"index only: the day of the Price index. Default: today in the Country.",
	),
	stale: z
		.enum(["include", "exclude", "only"])
		.default("include")
		.describe(
			"prices, groups, pivot: whether stale Prices (not confirmed within their Source's freshness days) are kept, left out, or the only ones shown. Every row says whether it is stale. The index never uses stale Prices.",
		),
	suspect: z
		.enum(["exclude", "include", "only"])
		.default("exclude")
		.describe(
			"prices, groups, pivot: whether suspect Prices are left out (the default), kept, or the only ones shown. A Price is suspect when its unit price is more than 10 times above or below the median unit price of its Product type in its Country (at least 3 open Prices), which most often means a misread pack size. Every Price row says whether it is suspect. The index does not use this key.",
		),
	cards: z
		.boolean()
		.default(false)
		.describe(
			"index only: use Card prices of the Loyalty cards the Shopper holds (my cards).",
		),
	minCoverage: z
		.number()
		.min(0)
		.max(1)
		.default(0.5)
		.describe(
			"index only: a Chain is ranked in a Category only when it prices at least this share of the Category's Product types.",
		),
	groupBy: z
		.array(ViewField)
		.min(1)
		.max(4)
		.optional()
		.describe(
			"groups only: up to 3 fields to group by (4 with country). The unit (kg, L, piece) is always the last group key.",
		),
	pivot: z
		.object({
			rows: ViewField,
			cols: ViewField,
			value: z.enum(PIVOT_VALUES).default("min"),
		})
		.optional()
		.describe(
			"pivot only: the field laid out as rows, the field laid out as columns, and the unit price statistic in each cell.",
		),
	sort: z
		.array(SortItem)
		.max(4)
		.optional()
		.describe(
			"Up to 3 sort keys, first wins (4 with country). Default: index by Category then rank; prices by unitPrice; groups by min; pivot by row.",
		),
	pageSize: z
		.number()
		.int()
		.min(1)
		.max(500)
		.default(100)
		.describe("Rows per page, 1 to 500."),
	cursor: z
		.string()
		.max(2000)
		.optional()
		.describe("nextCursor of the previous page of the same View."),
};

/** Strict: an unknown key is an error, so a typo never widens the answer. */
export const ViewObject = z.strictObject(viewShape);

/** The refinements of contracts/view.md, shared by the strict and lenient parses. */
function refineView(
	view: z.infer<typeof ViewObject>,
	ctx: z.RefinementCtx,
): void {
	if (view.show === "groups" && !view.groupBy)
		ctx.addIssue({
			code: "custom",
			path: ["groupBy"],
			message: 'show "groups" needs groupBy',
		});
	if (view.show === "pivot") {
		if (!view.pivot)
			ctx.addIssue({
				code: "custom",
				path: ["pivot"],
				message: 'show "pivot" needs pivot',
			});
		else if (view.pivot.rows === view.pivot.cols)
			ctx.addIssue({
				code: "custom",
				path: ["pivot", "cols"],
				message: "pivot rows and cols must differ",
			});
	}
	if (view.show === "index" && view.countries?.length !== 1)
		ctx.addIssue({
			code: "custom",
			path: ["countries"],
			message: 'show "index" needs exactly one Country',
		});
	if (view.when !== "current") {
		const days =
			(Date.parse(view.when.to) - Date.parse(view.when.from)) / 86_400_000;
		if (days < 0)
			ctx.addIssue({
				code: "custom",
				path: ["when", "from"],
				message: "when.from must not be after when.to",
			});
		else if (days > 400)
			ctx.addIssue({
				code: "custom",
				path: ["when", "to"],
				message: "when spans at most 400 days",
			});
	}
	const allowed: readonly string[] = SORT_KEYS_BY_SHOW[view.show];
	view.sort?.forEach((item, i) => {
		if (!allowed.includes(item.by))
			ctx.addIssue({
				code: "custom",
				path: ["sort", i, "by"],
				message: `show "${view.show}" sorts by ${allowed.join(", ")}`,
			});
	});
}

export const ViewSchema = ViewObject.superRefine(refineView).describe(
	"A View: filters, grouping, pivot and sort. A browser /explore link and an API body are the same View.",
);
export type View = z.output<typeof ViewSchema>;
export type ViewInput = z.input<typeof ViewSchema>;

/** Every key at its default: what `stripSearchParams` keeps out of the link. */
export const viewDefaults = {
	show: "index",
	when: "current",
	stale: "include",
	suspect: "exclude",
	cards: false,
	minCoverage: 0.5,
	pageSize: 100,
} as const satisfies Partial<View>;

/**
 * A bad key falls back to its default and is listed in `ignored`, so an old
 * or hand-edited link still opens (research R6). Used by `/explore`; the API
 * and MCP parse strictly.
 */
export function parseViewLenient(input: unknown): {
	view: View;
	ignored: string[];
} {
	const ignored: string[] = [];
	const source: Record<string, unknown> =
		typeof input === "object" && input !== null && !Array.isArray(input)
			? { ...(input as Record<string, unknown>) }
			: {};
	const kept: Record<string, unknown> = {};
	const shape: Record<string, z.ZodType> = viewShape;
	for (const [key, value] of Object.entries(source)) {
		const schema = shape[key];
		if (!schema) {
			ignored.push(key);
			continue;
		}
		if (value === undefined) continue;
		if (schema.safeParse(value).success) kept[key] = value;
		else ignored.push(key);
	}
	for (let attempt = 0; attempt < 4; attempt++) {
		const parsed = ViewSchema.safeParse(kept);
		if (parsed.success) return { view: parsed.data, ignored };
		for (const issue of parsed.error.issues) {
			const key = String(issue.path[0] ?? "show");
			// A show that lacks what it needs falls back to the Prices table.
			const needsShow =
				(key === "groupBy" || key === "pivot" || key === "countries") &&
				kept.show !== "prices";
			if (needsShow) kept.show = "prices";
			else delete kept[key];
			const name = needsShow ? "show" : key;
			if (!ignored.includes(name)) ignored.push(name);
		}
	}
	return { view: ViewSchema.parse({ show: "prices" }), ignored };
}

/** True when more than one Country is in scope (explore.no-cross-country-sums). */
export function manyCountries(view: Pick<View, "countries">): boolean {
	return !view.countries || view.countries.length > 1;
}

function sortedUnique<T extends string>(values: readonly T[] | undefined) {
	if (!values) return undefined;
	return [...new Set(values)].sort();
}

function defaultSort(view: View): SortItem[] | undefined {
	switch (view.show) {
		case "index":
			return [
				{ by: "category", dir: "asc" },
				{ by: "rank", dir: "asc" },
			];
		case "prices":
			return [{ by: "unitPrice", dir: "asc" }];
		case "groups":
			return [{ by: "min", dir: "asc" }];
		case "pivot":
			return undefined;
	}
}

/**
 * The fixed rules applied after parsing and before any query, returned in
 * every answer (contracts/view.md "normaliseView"):
 * 1. With more than one Country in scope, `country` is the first group key
 *    and the first sort key; a pivot's rows are split by Country too.
 * 2. Default sorts.
 * 3. Filter arrays de-duplicated and sorted, so two links that mean the same
 *    View compare equal.
 * 4. Keys that do not apply to `show` are dropped.
 */
export function normaliseView(view: View): View {
	const out: View = {
		show: view.show,
		when: view.when,
		stale: view.stale,
		suspect: view.suspect,
		cards: view.cards,
		minCoverage: view.minCoverage,
		pageSize: view.pageSize,
	};
	const setList = <K extends keyof View>(
		key: K,
		value: View[K] | undefined,
	) => {
		if (value !== undefined && (!Array.isArray(value) || value.length > 0))
			out[key] = value;
	};
	setList("countries", sortedUnique(view.countries));
	setList("chains", sortedUnique(view.chains));
	setList("stores", sortedUnique(view.stores));
	setList("categories", sortedUnique(view.categories));
	if (view.show !== "index") {
		setList("types", sortedUnique(view.types));
		setList(
			"brands",
			sortedUnique(view.brands?.map((b) => b.trim().toLowerCase())),
		);
		setList("kinds", sortedUnique(view.kinds));
		setList("sources", sortedUnique(view.sources));
		setList("sourceKinds", sortedUnique(view.sourceKinds));
		const q = view.q?.trim();
		if (q) out.q = q;
	}
	if (view.show === "index") {
		out.when = "current";
		out.stale = "include";
		out.suspect = "exclude";
		if (view.day) out.day = view.day;
	} else {
		out.cards = false;
		out.minCoverage = viewDefaults.minCoverage;
	}
	const many = manyCountries(out);
	if (view.show === "groups" && view.groupBy) {
		const fields = [...new Set(view.groupBy)];
		out.groupBy = many
			? ["country", ...fields.filter((f) => f !== "country")]
			: fields;
	}
	if (view.show === "pivot" && view.pivot) out.pivot = { ...view.pivot };

	const seen = new Set<string>();
	let sort = (view.sort ?? defaultSort(view) ?? []).filter((s) => {
		if (seen.has(s.by)) return false;
		seen.add(s.by);
		return true;
	});
	if (many && view.show !== "index")
		sort = [
			{ by: "country", dir: "asc" },
			...sort.filter((s) => s.by !== "country"),
		];
	if (sort.length > 0) out.sort = sort;
	if (view.cursor) out.cursor = view.cursor;
	return out;
}

/** A Chain key from a Country code and a Chain slug: `gb-tesco`. */
export function chainKey(countryCode: string, slug: string): string {
	return `${countryCode.toLowerCase()}-${slug}`;
}

/** The Country code and slug of a Chain key, or null when it is not one. */
export function parseChainKey(
	key: string,
): { country: CountryCode; slug: string } | null {
	const match = /^(gb|bg)-([a-z0-9-]{1,60})$/.exec(key);
	if (!match?.[1] || !match[2]) return null;
	return { country: match[1] === "gb" ? "GB" : "BG", slug: match[2] };
}

/** JSON with object keys sorted, so equal Views give equal text. */
export function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, v]) => v !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
	}
	return JSON.stringify(value);
}
