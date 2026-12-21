/**
 * Unit maths for Prices: reading a pack size from text, the unit price
 * (price.unit-price) and the size band check (price.size-band). Pure, with
 * no server imports, so pages may use it too.
 */

export type SizeUnit = "g" | "ml" | "piece";

/** One Product's pack: `quantity` in `unit` per item, `packCount` items. */
export interface Size {
	quantity: number;
	unit: SizeUnit;
	packCount: number;
}

/** A UK pint is 568 ml (rounded from 568.26). */
export const ML_PER_PINT = 568;

const UNIT_WORDS: ReadonlyArray<{
	pattern: string;
	unit: SizeUnit;
	factor: number;
}> = [
	{ pattern: "kg|kgs|кг", unit: "g", factor: 1000 },
	{ pattern: "g|gr|gram|grams|grammes|гр|г", unit: "g", factor: 1 },
	{ pattern: "ml|мл", unit: "ml", factor: 1 },
	{ pattern: "cl", unit: "ml", factor: 10 },
	{ pattern: "l|ltr|litre|litres|liter|liters|л", unit: "ml", factor: 1000 },
	{ pattern: "pints?|pt", unit: "ml", factor: ML_PER_PINT },
	{
		pattern: "pack|pk|pcs|pieces|piece|each|ea|rolls?|eggs|бр|броя",
		unit: "piece",
		factor: 1,
	},
];

const NUMBER = "(\\d+(?:[.,]\\d+)?)";
const UNIT = `(${UNIT_WORDS.map((u) => u.pattern).join("|")})`;
// The unit must not run into a following letter: "2 pints" yes, "2 grapes" no.
const END = "(?![\\p{L}])";
const MULTI = new RegExp(
	`(\\d+)\\s*[x×*х]\\s*${NUMBER}\\s*${UNIT}\\.?${END}`,
	"iu",
);
const SINGLE = new RegExp(`${NUMBER}\\s*${UNIT}\\.?${END}`, "iu");

function toNumber(text: string): number {
	return Number(text.replace(",", "."));
}

function unitOf(word: string): { unit: SizeUnit; factor: number } | null {
	const lower = word.toLowerCase();
	for (const entry of UNIT_WORDS)
		if (new RegExp(`^(?:${entry.pattern})$`, "iu").test(lower))
			return { unit: entry.unit, factor: entry.factor };
	return null;
}

/**
 * The pack size in a Product name or size text, such as "2.272L",
 * "4 pints", "6 x 1.5 L", "500 гр." or "12 pack". Null when none is found.
 * Quantities are kept in g, ml or pieces.
 */
export function parseSize(text: string): Size | null {
	const multi = MULTI.exec(text);
	if (multi?.[1] && multi[2] && multi[3]) {
		const unit = unitOf(multi[3]);
		const count = Number(multi[1]);
		const quantity = toNumber(multi[2]);
		if (unit && count > 0 && quantity > 0)
			return {
				quantity: round(quantity * unit.factor),
				unit: unit.unit,
				packCount: count,
			};
	}
	const single = SINGLE.exec(text);
	if (single?.[1] && single[2]) {
		const unit = unitOf(single[2]);
		const quantity = toNumber(single[1]);
		if (unit && quantity > 0)
			return {
				quantity: round(quantity * unit.factor),
				unit: unit.unit,
				packCount: 1,
			};
	}
	return null;
}

function round(value: number, places = 3): number {
	const scale = 10 ** places;
	return Math.round(value * scale) / scale;
}

/** The whole pack in its unit: quantity times pack count. */
export function totalQuantity(size: Size): number {
	return size.quantity * size.packCount;
}

export type UnitPer = "kg" | "L" | "piece";

export function unitPer(unit: SizeUnit): UnitPer {
	return unit === "g" ? "kg" : unit === "ml" ? "L" : "piece";
}

/** "per kg", "per L", "per piece". */
export function unitLabel(unit: SizeUnit): string {
	return `per ${unitPer(unit)}`;
}

/**
 * price.unit-price: minor units per kg, per L or per piece, to two
 * decimals. Null when the Product has no size.
 */
export function unitPriceMinor(
	amountMinor: number,
	size: Size | null,
): number | null {
	if (size === null) return null;
	const total = totalQuantity(size);
	if (!(total > 0)) return null;
	const perUnit = size.unit === "piece" ? 1 : 1000;
	return round((amountMinor * perUnit) / total, 2);
}

export interface Band {
	unit: SizeUnit;
	min: number;
	max: number;
}

/**
 * price.size-band: the whole pack (quantity times pack count) lies inside
 * the band, inclusive, in the band's unit. A Product with no size is
 * outside every band.
 */
export function inBand(size: Size | null, band: Band): boolean {
	if (size === null || size.unit !== band.unit) return false;
	const total = totalQuantity(size);
	return total >= band.min && total <= band.max;
}

/** A Product row's size, or null when it has none. */
export function sizeOf(row: {
	sizeQuantity: number | null;
	sizeUnit: SizeUnit | null;
	packCount: number;
}): Size | null {
	if (row.sizeQuantity === null || row.sizeUnit === null) return null;
	return {
		quantity: row.sizeQuantity,
		unit: row.sizeUnit,
		packCount: row.packCount,
	};
}
