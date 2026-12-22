import { describe, expect, test } from "bun:test";

import {
	fieldValueLabel,
	pivotRowLabel,
	priceTypeName,
	sizeWords,
} from "./explore-labels";
import { perUnit } from "./format";
import { translator } from "./i18n";

const bg = translator("bg");
const en = translator("en");

describe("Explore labels in the Shopper's language", () => {
	test("explore.filters: a Price row names its Product type in Bulgarian, else in English", () => {
		const row = {
			typeName: "fresh milk 3%, 1 L",
			typeNameBg: "Прясно мляко 3% 1 л",
		};
		expect(priceTypeName(row, "bg")).toBe("Прясно мляко 3% 1 л");
		expect(priceTypeName(row, "en")).toBe("fresh milk 3%, 1 L");
		expect(priceTypeName({ typeName: "butter", typeNameBg: null }, "bg")).toBe(
			"butter",
		);
		expect(priceTypeName({ typeName: null, typeNameBg: null }, "bg")).toBe("-");
	});

	test("explore.filters: pack sizes use Bulgarian unit words", () => {
		expect(sizeWords("415 g", "bg")).toBe("415 г");
		expect(sizeWords("4 x 500 ml", "bg")).toBe("4 x 500 мл");
		expect(sizeWords("1.5 kg", "bg")).toBe("1.5 кг");
		expect(sizeWords("2 L", "bg")).toBe("2 л");
		expect(sizeWords("6 pcs", "bg")).toBe("6 бр.");
		expect(sizeWords("415 g", "en")).toBe("415 g");
		expect(sizeWords(null, "bg")).toBe("");
		expect(perUnit(748, "kg", "EUR", "bg")).toMatch(/ \/ кг$/);
		expect(perUnit(145, "L", "EUR", "bg")).toMatch(/ \/ л$/);
		expect(perUnit(748, "kg", "GBP", "en")).toBe("£7.48 / kg");
	});

	test("explore.group-and-sort: group labels follow the Shopper's language", () => {
		const types = { label: "butter", labelBg: "масло" };
		expect(fieldValueLabel("type", "butter-250g", types, "bg", bg)).toBe(
			"масло",
		);
		expect(fieldValueLabel("type", "butter-250g", types, "en", en)).toBe(
			"butter",
		);
		// Kinds and source kinds are worded from their key.
		const shelf = { label: "shelf", labelBg: "shelf" };
		expect(fieldValueLabel("kind", "shelf", shelf, "bg", bg)).toBe(
			"Редовна цена",
		);
		expect(fieldValueLabel("kind", "shelf", shelf, "en", en)).toBe("Shelf");
		const online = { label: "online", labelBg: "online" };
		expect(fieldValueLabel("sourceKind", "online", online, "bg", bg)).toBe(
			"Онлайн",
		);
	});

	test("explore.pivot: a pivot row label is worded per field", () => {
		const cell = {
			row: { country: "BG", kind: "promo" },
			rowLabel: "BG / promo",
			rowLabelBg: "BG / promo",
		};
		expect(pivotRowLabel(cell, "bg", bg)).toBe("BG / Промо цена");
		const typeRow = {
			row: { type: "butter-250g" },
			rowLabel: "butter",
			rowLabelBg: "масло",
		};
		expect(pivotRowLabel(typeRow, "bg", bg)).toBe("масло");
	});
});
