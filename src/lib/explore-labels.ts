/**
 * Explore's words in the Shopper's language. The rows carry English and
 * Bulgarian names for Categories and Product types; kinds and source kinds
 * are worded from their key; pack sizes get Bulgarian unit words.
 * Client-safe and pure.
 */
import type { Language, Translate } from "./i18n";
import { PRICE_KINDS, SOURCE_KINDS } from "./view";

/** A Price row's Product type name, in Bulgarian when there is one. */
export function priceTypeName(
	row: { typeName: string | null; typeNameBg: string | null },
	language: Language,
): string {
	const name =
		language === "bg" ? (row.typeNameBg ?? row.typeName) : row.typeName;
	return name ?? "-";
}

const BG_UNIT: Record<string, string> = {
	g: "г",
	ml: "мл",
	kg: "кг",
	L: "л",
	pcs: "бр.",
	piece: "бр.",
};

/** A unit word: "kg", or "кг" in Bulgarian. */
export function unitWord(unit: string, language: Language): string {
	return language === "bg" ? (BG_UNIT[unit] ?? unit) : unit;
}

/** An Explore size label such as "4 x 500 g", with the unit word localised. */
export function sizeWords(label: string | null, language: Language): string {
	if (!label) return "";
	const m = /^(.*\d) (\S+)$/.exec(label);
	if (!m?.[1] || !m[2]) return label;
	return `${m[1]} ${unitWord(m[2], language)}`;
}

const isKind = (v: string): v is (typeof PRICE_KINDS)[number] =>
	(PRICE_KINDS as readonly string[]).includes(v);
const isSourceKind = (v: string): v is (typeof SOURCE_KINDS)[number] =>
	(SOURCE_KINDS as readonly string[]).includes(v);

/** One grouped or pivoted value's label, in the Shopper's language. */
export function fieldValueLabel(
	field: string,
	key: string | null,
	labels: { label: string; labelBg: string },
	language: Language,
	t: Translate,
): string {
	if (key !== null) {
		if (field === "kind" && isKind(key)) return t(`explore.kind.${key}`);
		if (field === "sourceKind" && isSourceKind(key))
			return t(`explore.sourceKind.${key}`);
	}
	if (field === "unit" && key !== null) return unitWord(key, language);
	return language === "bg" ? labels.labelBg : labels.label;
}

/** A pivot row's label: each row field worded on its own, joined by " / ". */
export function pivotRowLabel(
	cell: {
		row: Record<string, string | null>;
		rowLabel: string;
		rowLabelBg: string;
	},
	language: Language,
	t: Translate,
): string {
	const fields = Object.keys(cell.row);
	const en = cell.rowLabel.split(" / ");
	const bg = cell.rowLabelBg.split(" / ");
	if (en.length !== fields.length || bg.length !== fields.length)
		return language === "bg" ? cell.rowLabelBg : cell.rowLabel;
	return fields
		.map((field, i) =>
			fieldValueLabel(
				field,
				cell.row[field] ?? null,
				{ label: en[i] ?? "", labelBg: bg[i] ?? "" },
				language,
				t,
			),
		)
		.join(" / ");
}
