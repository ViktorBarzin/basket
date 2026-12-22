/**
 * An RFC 4180 CSV encoder for Explore exports (explore.export). Pure.
 * Fields with a comma, a double quote, a line break or edge spaces are
 * quoted, and quotes inside them doubled. Lines end with CRLF.
 */
export type CsvValue = string | number | boolean | null;

const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

export function csvField(value: CsvValue): string {
	if (value === null) return "";
	const text = typeof value === "string" ? value : String(value);
	return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvLine(values: readonly CsvValue[]): string {
	return `${values.map(csvField).join(",")}\r\n`;
}

/**
 * Minor units as decimal currency, such as 145 to "1.45" or 127.6432 to
 * "1.276432"; the currency code goes in its own column.
 */
export function decimalMoney(minor: number | null): string | null {
	if (minor === null) return null;
	const major = minor / 100;
	const fixed = major.toFixed(6).replace(/0+$/, "");
	const [whole = "0", fraction = ""] = fixed.split(".");
	return `${whole}.${fraction.padEnd(2, "0")}`;
}
