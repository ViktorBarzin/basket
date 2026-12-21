import type { ReactNode } from "react";

import type { Translate } from "#/lib/i18n";
import { cn } from "#/lib/utils";

export type PriceKindName = "shelf" | "promo" | "card";

/** "Shelf price", "Promo price", or the Card price named by its Loyalty card. */
export function kindLabel(
	kind: PriceKindName,
	loyaltyCardName: string | null,
	t: Translate,
): string {
	if (kind === "card")
		return loyaltyCardName
			? t("price.cardNamed", { card: loyaltyCardName })
			: t("price.card");
	return kind === "promo" ? t("price.promo") : t("price.shelf");
}

const KIND_STYLE: Record<PriceKindName, string> = {
	shelf: "border-foreground/25 text-foreground",
	promo: "border-promo bg-promo text-white",
	card: "border-card-price text-card-price",
};

/** The kind of one Price (price.has-kind-and-source, price.card-needs-card). */
export function KindChip({
	kind,
	children,
}: {
	kind: PriceKindName;
	children: ReactNode;
}) {
	return (
		<span
			data-testid="price-kind"
			data-kind={kind}
			className={cn(
				"inline-flex w-fit items-center rounded-sm border px-1.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase",
				KIND_STYLE[kind],
			)}
		>
			{children}
		</span>
	);
}

/** A small label: "online", "stale", "may need a card". */
export function Label({
	testId,
	tone,
	children,
}: {
	testId: string;
	tone: "online" | "stale" | "card";
	children: ReactNode;
}) {
	return (
		<span
			data-testid={testId}
			className={cn(
				"inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium",
				tone === "online" && "bg-muted text-muted-foreground",
				tone === "stale" && "border border-dashed border-stale text-stale",
				tone === "card" && "bg-card-price/10 text-card-price",
			)}
		>
			{children}
		</span>
	);
}
