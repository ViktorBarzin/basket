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

// Not inside a longer number, and not the bottom of a one-digit fraction:
// "1/2 pint" is no 2 pints. A range keeps its top: "360/400мл" is 400 ml.
const FREE = "(?<!\\d)(?<!\\d[.,])(?!(?<=(?:^|\\D)\\d/)\\d(?![\\d.,]))";
const NUMBER = "(\\d{1,3}(?:,\\d{3})+|\\d+(?:[.,]\\d+)?)";
const UNIT_WORD = `(?:${UNIT_WORDS.map((u) => u.pattern).join("|")})`;
const UNIT = `(${UNIT_WORD})`;
// The unit must not run into a following letter: "2 pints" yes, "2 grapes" no.
const END = "(?![\\p{L}])";
const TIMES = "[x×*х]";
const MULTI = new RegExp(
	`${FREE}(\\d+)\\s*${TIMES}\\s*${NUMBER}\\s*${UNIT}\\.?${END}`,
	"iu",
);
/** A size, then how many: "330ml 6 pack", "415G X 4". */
const SIZE_THEN_COUNT = new RegExp(
	`${FREE}${NUMBER}\\s*${UNIT}\\.?${END}\\s*[,-]?\\s*(?:${TIMES}\\s*(\\d+)(?![\\d.,])(?!\\s*${UNIT_WORD}${END})|(\\d+)\\s*-?\\s*(?:pack|pk)${END})`,
	"iu",
);
/** Things sold by the piece, named after their count: "6 Crumpets", "80 Tea Bags". */
const PIECE_NOUN =
	"eggs|crumpets|croissants|tea\\s*bags|apples|tomatoes|rolls|nappies|muffins|bagels|pancakes|wraps|tortillas|pittas|teacakes|scones|doughnuts";
const COUNT_THEN_NOUN = new RegExp(
	`${FREE}(\\d+)\\s+(?:[\\p{L}'-]+\\s+){0,3}?(?:${PIECE_NOUN})${END}`,
	"iu",
);
const SINGLE = new RegExp(`${FREE}${NUMBER}\\s*${UNIT}\\.?${END}`, "iu");
/** A count with no size: "Eggs Large x12". */
const BARE_COUNT = new RegExp(
	`(?<![\\p{L}\\d])${TIMES}\\s*(\\d+)(?![\\d.,])(?!\\s*${UNIT_WORD}${END})`,
	"iu",
);
const EACH = /(?<!\p{L})each(?!\p{L})/iu;

/**
 * A number in the size's unit. "1,000" is a thousand in g, ml or pieces
 * ("Milk 1,000ml"), and a decimal comma in kg or L ("1,500 кг" is 1.5 kg).
 */
function toNumber(text: string, factor: number): number {
	if (factor === 1 && /^\d{1,3}(?:,\d{3})+$/.test(text))
		return Number(text.replaceAll(",", ""));
	return Number(text.replace(",", "."));
}

function unitOf(word: string): { unit: SizeUnit; factor: number } | null {
	const lower = word.toLowerCase();
	for (const entry of UNIT_WORDS)
		if (new RegExp(`^(?:${entry.pattern})$`, "iu").test(lower))
			return { unit: entry.unit, factor: entry.factor };
	return null;
}

function pieces(count: number): Size | null {
	return count > 0 ? { quantity: count, unit: "piece", packCount: 1 } : null;
}

function sized(
	numberText: string,
	unitWord: string,
	packCount: number,
): Size | null {
	const unit = unitOf(unitWord);
	if (!unit || !(packCount > 0)) return null;
	const quantity = toNumber(numberText, unit.factor);
	if (!(quantity > 0)) return null;
	return {
		quantity: round(quantity * unit.factor),
		unit: unit.unit,
		packCount,
	};
}

/**
 * The pack size in a Product name or size text, such as "2.272L",
 * "4 pints", "6 x 1.5 L", "330ml 6 pack", "500 гр.", "12 pack",
 * "80 Tea Bags" or "x12". Null when none is found. Quantities are kept in
 * g, ml or pieces. A count before a piece noun beats a weight, since
 * those Product types are compared per piece.
 */
export function parseSize(text: string): Size | null {
	const multi = MULTI.exec(text);
	if (multi?.[1] && multi[2] && multi[3]) {
		const size = sized(multi[2], multi[3], Number(multi[1]));
		if (size) return size;
	}
	const then = SIZE_THEN_COUNT.exec(text);
	if (then?.[1] && then[2]) {
		const size = sized(then[1], then[2], Number(then[3] ?? then[4]));
		if (size) return size;
	}
	const noun = COUNT_THEN_NOUN.exec(text);
	if (noun?.[1]) {
		const size = pieces(Number(noun[1]));
		if (size) return size;
	}
	const single = SINGLE.exec(text);
	if (single?.[1] && single[2]) {
		const size = sized(single[1], single[2], 1);
		if (size) return size;
	}
	const bare = BARE_COUNT.exec(text);
	if (bare?.[1]) return pieces(Number(bare[1]));
	return EACH.test(text) ? pieces(1) : null;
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
