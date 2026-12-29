/**
 * How the pages write money, unit prices, sizes and dates. Client-safe.
 */
import type { Language } from "./i18n";
import { type Size, totalQuantity, unitPer } from "./units";

export type CountryCode = "GB" | "BG";

/** A Country code read from data: "BG", else "GB". */
export function asCountry(code: string): CountryCode {
	return code === "BG" ? "BG" : "GB";
}

const CURRENCY: Record<CountryCode, string> = { GB: "GBP", BG: "EUR" };

function locale(language: Language): string {
	return language === "bg" ? "bg-BG" : "en-GB";
}

/** Minor units (pence, euro cents) as money, such as "£1.55". */
export function money(
	amountMinor: number,
	country: CountryCode,
	language: Language,
): string {
	return new Intl.NumberFormat(locale(language), {
		style: "currency",
		currency: CURRENCY[country],
	}).format(amountMinor / 100);
}

/** "£1.36 / L", or a dash when the Product has no size. */
export function unitPrice(
	unitPriceMinor: number | null,
	unit: Size["unit"],
	country: CountryCode,
	language: Language,
): string {
	if (unitPriceMinor === null) return "-";
	return `${money(Math.round(unitPriceMinor), country, language)} / ${unitPer(unit)}`;
}

/** "1,136 ml", "4 x 250 g". */
export function sizeText(size: Size | null, language: Language): string {
	if (size === null) return "";
	const n = new Intl.NumberFormat(locale(language), {
		maximumFractionDigits: 2,
	});
	const unit =
		size.unit === "piece" ? (language === "bg" ? "бр." : "pcs") : size.unit;
	return size.packCount > 1
		? `${size.packCount} x ${n.format(size.quantity)} ${unit}`
		: `${n.format(totalQuantity(size))} ${unit}`;
}

/** A band such as "500 to 2,500 ml". */
export function bandText(
	band: { min: number; max: number; unit: Size["unit"] },
	language: Language,
): string {
	const n = new Intl.NumberFormat(locale(language), {
		maximumFractionDigits: 2,
	});
	const unit =
		band.unit === "piece" ? (language === "bg" ? "бр." : "pcs") : band.unit;
	const to = language === "bg" ? "до" : "to";
	return band.min === band.max
		? `${n.format(band.min)} ${unit}`
		: `${n.format(band.min)} ${to} ${n.format(band.max)} ${unit}`;
}

/**
 * An ISO date as "21 Dec" ("21.12" in Bulgarian). Day and month come from
 * Intl, the separator is ours, for the reason under shortDateTime.
 */
export function shortDate(iso: string | null, language: Language): string {
	if (!iso) return "";
	const parts = new Intl.DateTimeFormat(locale(language), {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	}).formatToParts(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
	return dayMonth(parts, language);
}

/** "21 Dec" or "21.12" from Intl's parts, with our own separator. */
function dayMonth(
	parts: Intl.DateTimeFormatPart[],
	language: Language,
): string {
	const day = partValue(parts, "day");
	const month = partValue(parts, "month");
	return language === "bg" ? `${day}.${month}` : `${day} ${month}`;
}

function partValue(
	parts: Intl.DateTimeFormatPart[],
	type: Intl.DateTimeFormatPartTypes,
): string {
	return parts.find((p) => p.type === type)?.value ?? "";
}

const TIME_ZONE: Record<CountryCode, string> = {
	GB: "Europe/London",
	BG: "Europe/Sofia",
};

/**
 * A timestamp as "21 Dec, 08:05" ("21.12, 08:05" in Bulgarian) in the
 * Country's time zone. The server and the browser both render it, so only
 * the day, month and time values come from Intl and the separators are
 * ours: Bun 1.5's ICU 79 writes Bulgarian dates and times as
 * "21.12., 08:05 ч." where the browser's ICU 78 writes "21.12, 08:05", and
 * React fails hydration on the difference.
 */
export function shortDateTime(
	iso: string | null,
	country: CountryCode,
	language: Language,
): string {
	if (!iso) return "";
	const parts = new Intl.DateTimeFormat(locale(language), {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		timeZone: TIME_ZONE[country],
	}).formatToParts(new Date(iso));
	return `${dayMonth(parts, language)}, ${partValue(parts, "hour")}:${partValue(parts, "minute")}`;
}

/** The Country whose currency an Explore row is in. */
export function currencyCountry(currency: "GBP" | "EUR"): CountryCode {
	return currency === "EUR" ? "BG" : "GB";
}

/** An Explore unit price, already per kg, L or piece: "£1.36 / L". */
export function perUnit(
	minor: number | null,
	per: "kg" | "L" | "piece" | null,
	currency: "GBP" | "EUR",
	language: Language,
): string {
	if (minor === null) return "-";
	const amount = money(Math.round(minor), currencyCountry(currency), language);
	if (!per) return amount;
	const bg = { kg: "кг", L: "л", piece: "бр." } as const;
	const unit = language === "bg" ? bg[per] : per;
	return `${amount} / ${unit}`;
}
