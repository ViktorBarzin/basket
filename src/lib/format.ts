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

/** An ISO date as "21 Dec". */
export function shortDate(iso: string | null, language: Language): string {
	if (!iso) return "";
	return new Intl.DateTimeFormat(locale(language), {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	}).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
}

const TIME_ZONE: Record<CountryCode, string> = {
	GB: "Europe/London",
	BG: "Europe/Sofia",
};

/** A timestamp as "21 Dec, 08:05" in the Country's time zone. */
export function shortDateTime(
	iso: string | null,
	country: CountryCode,
	language: Language,
): string {
	if (!iso) return "";
	return new Intl.DateTimeFormat(locale(language), {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: TIME_ZONE[country],
	}).format(new Date(iso));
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
