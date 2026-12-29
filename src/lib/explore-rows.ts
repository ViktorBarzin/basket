/**
 * The rows a View answers with (contracts/view.md "ViewAnswer"), as zod
 * schemas, so the table, the API, MCP and the CSV share one shape
 * (outcome.agent-matches-ui). The CSV columns are these schemas' keys in
 * order (research R7). Pure.
 */
import { z } from "zod";

import { type CsvValue, decimalMoney } from "./csv";
import {
	CountryCode,
	FIELDS,
	FILTER_KEYS,
	PRICE_KINDS,
	SHOWS,
	type Show,
	SOURCE_KINDS,
	type ViewField,
	ViewObject,
} from "./view";

const Currency = z.enum(["GBP", "EUR"]);
const UnitPer = z
	.enum(["kg", "L", "piece"])
	.describe("What a unit price is per.");
const Day = z.string().describe("A calendar date, YYYY-MM-DD.");

/** A Product's photo address (product.photo), shared by every row that names a Product. */
export const ProductPhoto = z
	.string()
	.nullable()
	.describe(
		"The Product's photo on the Chain's own site (https), as its Source gave it; null when it gave none.",
	);

/** A Product type's photo (explore.photos). */
export const TypePhoto = z
	.string()
	.nullable()
	.describe(
		"A photo for the Product type (https): its cheapest fresh Product's photo in the Country, else any of its Products' photos; null when none has one.",
	);

export const PriceRow = z
	.object({
		priceId: z.number().int(),
		country: CountryCode,
		currency: Currency,
		chain: z.string().describe("Chain key, such as gb-tesco."),
		chainName: z.string(),
		storeId: z
			.string()
			.nullable()
			.describe("Null for a Chain-wide Price (most Online prices)."),
		storeName: z.string().nullable(),
		category: z.string().nullable().describe("Category slug."),
		type: z.string().nullable().describe("Product type slug."),
		typeName: z.string().nullable(),
		typeNameBg: z
			.string()
			.nullable()
			.describe("The Product type's name in Bulgarian."),
		productId: z.string(),
		productName: z.string(),
		brand: z.string().nullable(),
		imageUrl: ProductPhoto,
		sizeLabel: z.string().nullable().describe("Such as 4 x 500 g."),
		kind: z.enum(PRICE_KINDS),
		amountMinor: z
			.number()
			.int()
			.describe("Pack price in minor units (pence, euro cents)."),
		unitPriceMinor: z
			.number()
			.nullable()
			.describe("Minor units per unit; null when the Product has no size."),
		unit: UnitPer.nullable(),
		source: z.string().describe("Source slug."),
		sourceKind: z.enum(SOURCE_KINDS),
		online: z.boolean().describe("An Online price."),
		mayIncludeCard: z
			.boolean()
			.describe("A gov-file Promo price that may need a Loyalty card."),
		needsCard: z.boolean().describe("A Card price."),
		seenFrom: Day,
		seenTo: Day.nullable().describe("Null while the Price is open."),
		lastSeen: Day.nullable(),
		stale: z
			.boolean()
			.describe(
				"Not confirmed by its Source within its freshness days, as of today.",
			),
		suspect: z
			.boolean()
			.describe(
				"Its unit price is more than 10 times above or below its Product type's median in its Country; most often a misread pack size.",
			),
	})
	.describe("One Price interval.");
export type PriceRow = z.infer<typeof PriceRow>;

const FieldValues = z
	.record(z.string(), z.string().nullable())
	.describe("Group key per ViewField, plus unit.");
const FieldLabels = z.record(z.string(), z.string());

export const GroupRow = z
	.object({
		key: FieldValues,
		label: FieldLabels,
		labelBg: FieldLabels.describe(
			"The labels in Bulgarian: Category and Product type names differ.",
		),
		count: z.number().int(),
		minUnit: z.number().nullable(),
		medianUnit: z.number().nullable(),
		maxUnit: z.number().nullable(),
		unit: UnitPer.nullable(),
		currency: Currency,
		imageUrl: z
			.string()
			.nullable()
			.describe(
				"Grouped by product: the Product's photo. Else grouped by type: the Product type's photo (its cheapest fresh Product's). Null otherwise, or when there is none.",
			),
	})
	.describe("One group: count, min, median and max unit price.");
export type GroupRow = z.infer<typeof GroupRow>;

export const PivotCell = z
	.object({
		row: FieldValues,
		col: z.string().nullable(),
		rowLabel: z.string(),
		rowLabelBg: z.string().describe("rowLabel in Bulgarian."),
		colLabel: z.string(),
		colLabelBg: z.string().describe("colLabel in Bulgarian."),
		value: z
			.number()
			.nullable()
			.describe("The chosen statistic; null when the cell mixes units."),
		count: z.number().int(),
		unit: UnitPer.nullable(),
		mixedUnits: z.boolean(),
		currency: Currency,
		imageUrl: z
			.string()
			.nullable()
			.describe(
				"Rows by product: the Product's photo. Rows by type: the Product type's photo. Null otherwise, or when there is none.",
			),
	})
	.describe("One pivot cell.");
export type PivotCell = z.infer<typeof PivotCell>;

export const PriceIndexRow = z
	.object({
		country: CountryCode,
		day: Day.describe(
			"The day the index is for; earlier than asked when no later day is computed.",
		),
		category: z.string(),
		categoryName: z.string(),
		chain: z.string(),
		chainName: z.string(),
		typesPriced: z.number().int(),
		typesInCategory: z.number().int(),
		ranked: z
			.boolean()
			.describe(
				"Coverage at least minCoverage and at least 3 shared types, so totalMinor is set. With one such Chain in the Category, rank is null and nothing is cheapest.",
			),
		sharedTypes: z.number().int(),
		shared: z
			.array(z.string())
			.describe(
				"The shared Product type slugs the total covers; empty when the Category has no ranking.",
			),
		totalMinor: z
			.number()
			.int()
			.nullable()
			.describe(
				"Sum over the shared types of best unit price times the type's reference quantity (its size band midpoint), so a typical size of each.",
			),
		vsCheapestPct: z.number().nullable(),
		rank: z
			.number()
			.int()
			.nullable()
			.describe(
				"1 = cheapest; ties share a rank. Null unless at least 2 Chains are ranked.",
			),
		cheapest: z.boolean(),
		usesCardPrices: z.boolean(),
		currency: Currency,
	})
	.describe("One Chain's Price index in one Category.");
export type PriceIndexRow = z.infer<typeof PriceIndexRow>;

export const ColumnType = z.enum([
	"text",
	"money",
	"unitMoney",
	"int",
	"pct",
	"date",
	"bool",
]);
export const Column = z.object({
	key: z.string(),
	label: z.string(),
	type: ColumnType,
});
export type Column = z.infer<typeof Column>;

export const ViewAnswer = z
	.object({
		view: ViewObject.describe("The View as answered, normalised."),
		show: z.enum(SHOWS),
		columns: z.array(Column),
		rows: z.array(z.union([PriceIndexRow, PriceRow, GroupRow, PivotCell])),
		nextCursor: z.string().nullable(),
		cardsHeld: z
			.array(z.string())
			.describe("Chain keys whose Loyalty card the Shopper holds."),
		emptiedBy: z
			.enum(FILTER_KEYS)
			.nullable()
			.describe("When rows is empty: the filter that removed the last rows."),
		ignored: z.array(z.string()),
		asOf: z.string().describe("When the answer was computed (ISO time)."),
	})
	.describe("The answer to a View.");
export type ViewAnswer = z.infer<typeof ViewAnswer>;
export type ExploreRow = ViewAnswer["rows"][number];

export const FIELD_LABELS: Record<ViewField | "unit", string> = {
	country: "Country",
	chain: "Chain",
	store: "Store",
	category: "Category",
	type: "Product type",
	product: "Product",
	brand: "Brand",
	kind: "Kind",
	source: "Source",
	sourceKind: "Source kind",
	unit: "Unit",
};

const PRICE_COLUMNS: Column[] = [
	{ key: "priceId", label: "Price id", type: "int" },
	{ key: "country", label: "Country", type: "text" },
	{ key: "currency", label: "Currency", type: "text" },
	{ key: "chain", label: "Chain key", type: "text" },
	{ key: "chainName", label: "Chain", type: "text" },
	{ key: "storeId", label: "Store id", type: "text" },
	{ key: "storeName", label: "Store", type: "text" },
	{ key: "category", label: "Category", type: "text" },
	{ key: "type", label: "Product type key", type: "text" },
	{ key: "typeName", label: "Product type", type: "text" },
	{ key: "productId", label: "Product id", type: "text" },
	{ key: "productName", label: "Product", type: "text" },
	{ key: "brand", label: "Brand", type: "text" },
	{ key: "sizeLabel", label: "Size", type: "text" },
	{ key: "kind", label: "Kind", type: "text" },
	{ key: "amountMinor", label: "Price", type: "money" },
	{ key: "unitPriceMinor", label: "Unit price", type: "unitMoney" },
	{ key: "unit", label: "Per", type: "text" },
	{ key: "source", label: "Source", type: "text" },
	{ key: "sourceKind", label: "Source kind", type: "text" },
	{ key: "online", label: "Online", type: "bool" },
	{ key: "mayIncludeCard", label: "May need a card", type: "bool" },
	{ key: "needsCard", label: "Card price", type: "bool" },
	{ key: "seenFrom", label: "Seen from", type: "date" },
	{ key: "seenTo", label: "Seen to", type: "date" },
	{ key: "lastSeen", label: "Last seen", type: "date" },
	{ key: "stale", label: "Stale", type: "bool" },
	{ key: "suspect", label: "Suspect", type: "bool" },
];

const INDEX_COLUMNS: Column[] = [
	{ key: "country", label: "Country", type: "text" },
	{ key: "currency", label: "Currency", type: "text" },
	{ key: "day", label: "Day", type: "date" },
	{ key: "category", label: "Category key", type: "text" },
	{ key: "categoryName", label: "Category", type: "text" },
	{ key: "chain", label: "Chain key", type: "text" },
	{ key: "chainName", label: "Chain", type: "text" },
	{ key: "typesPriced", label: "Types priced", type: "int" },
	{ key: "typesInCategory", label: "Types in Category", type: "int" },
	{ key: "ranked", label: "Ranked", type: "bool" },
	{ key: "sharedTypes", label: "Shared types", type: "int" },
	{ key: "totalMinor", label: "Price index", type: "money" },
	{ key: "vsCheapestPct", label: "Against cheapest", type: "pct" },
	{ key: "rank", label: "Rank", type: "int" },
	{ key: "cheapest", label: "Cheapest", type: "bool" },
	{ key: "usesCardPrices", label: "Uses Card prices", type: "bool" },
];

/** The columns of an answer, in CSV order. */
export function columnsFor(
	show: Show,
	opts: {
		groupBy?: readonly ViewField[];
		pivotRows?: readonly ViewField[];
	} = {},
): Column[] {
	switch (show) {
		case "index":
			return INDEX_COLUMNS;
		case "prices":
			return PRICE_COLUMNS;
		case "groups":
			return [
				...(opts.groupBy ?? []).map(
					(f): Column => ({ key: f, label: FIELD_LABELS[f], type: "text" }),
				),
				{ key: "unit", label: "Per", type: "text" },
				{ key: "count", label: "Prices", type: "int" },
				{ key: "minUnit", label: "Min unit price", type: "unitMoney" },
				{ key: "medianUnit", label: "Median unit price", type: "unitMoney" },
				{ key: "maxUnit", label: "Max unit price", type: "unitMoney" },
				{ key: "currency", label: "Currency", type: "text" },
			];
		case "pivot":
			return [
				...(opts.pivotRows ?? []).map(
					(f): Column => ({ key: f, label: FIELD_LABELS[f], type: "text" }),
				),
				{ key: "col", label: "Column", type: "text" },
				{ key: "value", label: "Value", type: "unitMoney" },
				{ key: "count", label: "Prices", type: "int" },
				{ key: "unit", label: "Per", type: "text" },
				{ key: "mixedUnits", label: "Mixed units", type: "bool" },
				{ key: "currency", label: "Currency", type: "text" },
			];
	}
}

/** A pack size as text, such as "1136 ml" or "4 x 500 g"; null with no size. */
export function sizeText(
	quantity: string | number | null,
	unit: string | null,
	packCount: number,
): string | null {
	if (quantity === null || unit === null) return null;
	const one = `${Number(quantity)} ${unit === "piece" ? "pcs" : unit}`;
	return packCount > 1 ? `${packCount} x ${one}` : one;
}

/** Every Field, for the catalog. */
export const ALL_FIELDS = FIELDS;

/** One cell of a row: a group's label for a grouped Field, a pivot row's key. */
function cellOf(row: ExploreRow, key: string): unknown {
	if ("label" in row && key in row.label) return row.label[key];
	if ("rowLabel" in row) {
		if (key in row.row) return row.row[key];
		if (key === "col") return row.colLabel;
	}
	return (row as Record<string, unknown>)[key];
}

/** One row as CSV values in `columns` order, money as decimal currency. */
export function csvValues(
	row: ExploreRow,
	columns: readonly Column[],
): CsvValue[] {
	return columns.map((col) => {
		const value = cellOf(row, col.key);
		if (col.type === "money" || col.type === "unitMoney")
			return decimalMoney(typeof value === "number" ? value : null);
		if (
			typeof value === "string" ||
			typeof value === "number" ||
			typeof value === "boolean"
		)
			return value;
		return null;
	});
}
