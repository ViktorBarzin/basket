import { cn } from "@viktorbarzin/ui";
import type { ReactNode } from "react";

import type { Translate } from "#/lib/i18n";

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

/** Why a row is stale; the same shape as the comparison's `staleReason`. */
export type StaleReasonShape =
	| { kind: "not_seen"; days: number }
	| { kind: "no_good_run"; days: number }
	| { kind: "offer_ended" };

/** fresh.stale-after-limit: one line on why this Price is not used as current. */
export function staleReasonText(
	reason: StaleReasonShape,
	t: Translate,
): string {
	switch (reason.kind) {
		case "not_seen":
			return t("stale.notSeen", { days: String(reason.days) });
		case "no_good_run":
			return t("stale.noGoodRun", { days: String(reason.days) });
		case "offer_ended":
			return t("stale.offerEnded");
	}
}

const KIND_STYLE: Record<PriceKindName, string> = {
	shelf: "border-foreground/25 text-foreground",
	promo: "border-promo bg-promo text-promo-foreground",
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
export function PriceLabel({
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
				tone === "stale" &&
					"border border-dashed border-muted-foreground text-muted-foreground",
				tone === "card" && "bg-card-price/10 text-card-price",
			)}
		>
			{children}
		</span>
	);
}
