import { cn } from "@viktorbarzin/ui";
import type { ReactNode } from "react";

import { type CountryCode, money } from "#/lib/format";
import { type Language, useLanguage } from "#/lib/i18n";
import type { ReceiptStatus } from "#/lib/receipt-status";

/** The Country whose money a Receipt is in: its currency, else its Chain's. */
export function receiptCountry(
	currency: string | null,
	chainCountry?: string | null,
): CountryCode {
	if (currency === "EUR") return "BG";
	if (currency === "GBP") return "GB";
	return chainCountry === "BG" ? "BG" : "GB";
}

export function amount(
	minor: number,
	country: CountryCode,
	language: Language,
): string {
	return money(minor, country, language);
}

const STATUS_TONE: Record<ReceiptStatus, string> = {
	uploading: "border-dashed text-muted-foreground",
	reading: "border-foreground/40 text-foreground animate-pulse",
	read: "border-tag bg-tag text-tag-foreground",
	unreadable: "border-promo text-promo",
	failed: "border-destructive bg-destructive text-destructive-foreground",
	confirmed: "border-foreground bg-foreground text-background",
	duplicate: "border-muted-foreground text-muted-foreground line-through",
};

/** A Receipt's status as a small stamped label. */
export function StatusChip({ status }: { status: ReceiptStatus }) {
	const { t } = useLanguage();
	return (
		<span
			data-testid="receipt-status"
			data-status={status}
			className={cn(
				"inline-flex shrink-0 items-center rounded-sm border px-1.5 py-0.5 font-heading text-[11px] font-bold tracking-wide uppercase",
				STATUS_TONE[status],
			)}
		>
			{t(`receipt.status.${status}`)}
		</span>
	);
}

/** A slip of till paper with torn top and bottom edges. */
export function Slip({
	children,
	className,
	testId,
}: {
	children: ReactNode;
	className?: string;
	testId?: string;
}) {
	return (
		<div
			data-testid={testId}
			className={cn(
				"slip relative bg-card px-4 py-5 shadow-[0_1px_2px_rgb(0_0_0/0.08),0_8px_24px_-12px_rgb(0_0_0/0.25)]",
				className,
			)}
		>
			{children}
		</div>
	);
}

/** A dashed rule, as printed between parts of a till receipt. */
export function Rule() {
	return (
		<hr className="my-3 border-0 border-t border-dashed border-foreground/25" />
	);
}
