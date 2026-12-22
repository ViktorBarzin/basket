/**
 * Reads one Lidl product item into Observations (research R6): an item of
 * Lidl's search service (`/q/api/search`, `gridbox.data` inside each item)
 * or the same data in a page's `data-grid-data` attribute. lidl.co.uk and
 * lidl.bg serve the same items, so lidl-bg-offers reuses this parser with
 * its own time zone and the `ian` code, which the Bulgarian gov file uses.
 *
 * Per item: `price.price` is a Shelf price, or a Promo price plus a Shelf
 * price at `price.oldPrice` or `price.discount.deletedPrice` when that is
 * higher. The Lidl Plus price is a Card price (price.card-needs-card). Dates
 * come from `regionsPrices["1"]`, else from `storeStartDate` and
 * `storeEndDate`, as dates in `timeZone`.
 *
 * The photo (product.photo) is `image`, the 427 x 320 picture Lidl's own
 * product tiles show, else the first of `imageList`. Lidl's image addresses
 * are signed, so Basket keeps them as given.
 */
import { z } from "zod";

import { todayIn } from "#/lib/dates";
import { photoUrl } from "#/lib/photo";
import type { Observation } from "../types.server";

const money = z.number().nullish();
const text = z.object({ text: z.string().nullish() }).nullish();
/** A broken photo field drops the photo, never the prices. */
const photoText = z.string().nullish().catch(null);

const priceBlock = z.object({
	price: money,
	oldPrice: money,
	packaging: text,
	basePrice: text,
	discount: z.object({ deletedPrice: money }).nullish(),
	startDate: z.string().nullish(),
	endDate: z.string().nullish(),
});

const itemData = z.object({
	productId: z.union([z.number(), z.string()]),
	fullTitle: z.string().nullish(),
	title: z.string().nullish(),
	brand: z.object({ name: z.string().nullish() }).nullish(),
	ians: z.array(z.string()).nullish(),
	canonicalPath: z.string().nullish(),
	image: photoText,
	imageList: z.array(z.unknown()).nullish().catch(null),
	price: priceBlock.nullish(),
	regionsPrices: z
		.record(
			z.string(),
			z.object({
				currentPrice: priceBlock.nullish(),
				currentLidlPlusPrice: z
					.object({ price: priceBlock.nullish() })
					.nullish(),
			}),
		)
		.nullish(),
	lidlPlus: z.array(z.object({ price: priceBlock.nullish() })).nullish(),
	storeStartDate: z.number().nullish(),
	storeEndDate: z.number().nullish(),
	keyfacts: z
		.object({
			supplementalDescription: z.string().nullish(),
			wonCategoryPrimary: z.string().nullish(),
		})
		.nullish(),
});

const item = z.object({
	type: z.string().optional(),
	gridbox: z.object({ data: itemData }),
});

/** The listing around the items; anything else ends the run with a parse error. */
export const lidlListing = z.object({
	numFound: z.number().int().nonnegative(),
	offset: z.number().int().nonnegative(),
	items: z.array(z.unknown()),
});

export type ItemResult =
	| { kind: "ok"; observations: Observation[] }
	| { kind: "skip"; reason: string }
	/** Not a product (a teaser or content tile): neither read nor counted. */
	| { kind: "ignore" };

type PriceBlock = z.infer<typeof priceBlock>;

function minor(amount: number | null | undefined): number | null {
	if (amount === null || amount === undefined || !(amount > 0)) return null;
	return Math.round(amount * 100);
}

const REGULAR_PRICE = /regular price\s*[£€]\s*(\d+(?:[.,]\d+)?)/i;

function regularPrice(block: PriceBlock | null | undefined): number | null {
	const found = REGULAR_PRICE.exec(block?.basePrice?.text ?? "");
	return found?.[1] ? minor(Number(found[1].replace(",", "."))) : null;
}

function packagingText(block: PriceBlock | null | undefined): string | null {
	const value = block?.packaging?.text?.split("|")[0]?.trim();
	return value ? value : null;
}

export interface LidlParseOptions {
	/** Dates are days in this zone. */
	timeZone: string;
	/**
	 * The Product code: `productId` (default, Lidl's web id) or `ian`, the
	 * first IAN padded to 7 digits, which Lidl's rows in the Bulgarian gov
	 * file use.
	 */
	codeBy?: "productId" | "ian";
}

/** The first IAN padded to the gov file's 7 digits, else `lidl-<productId>`. */
export function ianCode(d: {
	productId: number | string;
	ians?: readonly string[] | null;
}): string {
	const ian = d.ians?.find((i) => /^\d+$/.test(i));
	return ian ? ian.padStart(7, "0") : `lidl-${d.productId}`;
}

/** One search-service item: `gridbox.data` inside an item of type `product`. */
export function parseLidlItem(
	raw: unknown,
	opts: LidlParseOptions,
): ItemResult {
	if (
		typeof raw === "object" &&
		raw !== null &&
		"type" in raw &&
		raw.type !== "product"
	)
		return { kind: "ignore" };
	const parsed = item.safeParse(raw);
	if (!parsed.success)
		return { kind: "skip", reason: `item: ${parsed.error.issues[0]?.message}` };
	return observationsOf(parsed.data.gridbox.data, opts);
}

/** One item's data with no wrapper, as in a page's `data-grid-data` attribute. */
export function parseLidlData(
	raw: unknown,
	opts: LidlParseOptions,
): ItemResult {
	const parsed = itemData.safeParse(raw);
	if (!parsed.success)
		return { kind: "skip", reason: `item: ${parsed.error.issues[0]?.message}` };
	return observationsOf(parsed.data, opts);
}

function observationsOf(
	d: z.infer<typeof itemData>,
	opts: LidlParseOptions,
): ItemResult {
	const name = (d.fullTitle ?? d.title ?? "").trim();
	if (!name) return { kind: "skip", reason: `item ${d.productId}: no name` };
	const dayOf = (instant: string | number | null | undefined) =>
		instant === null || instant === undefined
			? undefined
			: todayIn(
					opts.timeZone,
					new Date(typeof instant === "number" ? instant * 1000 : instant),
				);
	const region = d.regionsPrices?.["1"];
	const current = region?.currentPrice;
	const plus = region?.currentLidlPlusPrice?.price ?? d.lidlPlus?.[0]?.price;

	const product: Observation["product"] = {
		code: opts.codeBy === "ian" ? ianCode(d) : String(d.productId),
		name,
		raw: {
			productId: d.productId,
			ians: d.ians ?? [],
			wonCategoryPrimary: d.keyfacts?.wonCategoryPrimary ?? null,
			canonicalPath: d.canonicalPath ?? null,
			unitPriceText:
				d.price?.basePrice?.text ?? current?.basePrice?.text ?? null,
		},
	};
	const brand = d.brand?.name;
	if (brand) product.brand = brand;
	const photo = photoUrl(d.image) ?? photoUrl(d.imageList?.[0]);
	if (photo) product.imageUrl = photo;
	const sizeText =
		packagingText(d.price) ??
		packagingText(current) ??
		packagingText(plus) ??
		d.keyfacts?.supplementalDescription;
	if (sizeText) product.sizeText = sizeText;

	const storeDates = {
		validFrom: dayOf(d.storeStartDate),
		validTo: dayOf(d.storeEndDate),
	};
	const shelfDates = {
		validFrom: dayOf(current?.startDate) ?? storeDates.validFrom,
		validTo: dayOf(current?.endDate) ?? storeDates.validTo,
	};
	const observations: Observation[] = [];
	const add = (
		kind: Observation["kind"],
		amountMinor: number,
		dates: { validFrom: string | undefined; validTo: string | undefined },
	) => {
		const o: Observation = { product, storeKey: null, kind, amountMinor };
		if (dates.validFrom) o.validFrom = dates.validFrom;
		if (dates.validTo) o.validTo = dates.validTo;
		observations.push(o);
	};

	const pay = minor(d.price?.price ?? current?.price);
	const before = Math.max(
		minor(d.price?.oldPrice ?? current?.oldPrice) ?? 0,
		minor(d.price?.discount?.deletedPrice ?? current?.discount?.deletedPrice) ??
			0,
	);
	let lowestPublic: number | null = null;
	if (pay !== null) {
		if (before > pay) {
			add("promo", pay, shelfDates);
			add("shelf", before, shelfDates);
		} else add("shelf", pay, shelfDates);
		lowestPublic = pay;
	}

	const card = minor(plus?.price);
	if (card !== null && (lowestPublic === null || card < lowestPublic)) {
		add("card", card, {
			validFrom: dayOf(plus?.startDate) ?? storeDates.validFrom,
			validTo: dayOf(plus?.endDate) ?? storeDates.validTo,
		});
		if (pay === null) {
			const regular =
				regularPrice(plus) ??
				minor(Math.max(plus?.oldPrice ?? 0, plus?.discount?.deletedPrice ?? 0));
			if (regular !== null && regular > card) add("shelf", regular, storeDates);
		}
	}

	if (observations.length === 0) return { kind: "skip", reason: "no price" };
	return { kind: "ok", observations };
}
