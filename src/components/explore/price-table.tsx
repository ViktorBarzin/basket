/**
 * The Prices tab (explore.filters, fresh.stale-after-limit): one row per
 * Price interval, column headers sort the View. Stale rows are greyed and
 * labelled; Online prices and gov-file Promo prices that may need a card
 * say so. "Seen" is the day the Price was last seen, as on the Product type
 * page. Price and unit price follow Product and Chain, so they stay in view
 * when the shell's sidebar leaves the table too narrow and it scrolls
 * sideways. On a phone each row is a card with the unit price first.
 */
import { Link } from "@tanstack/react-router";
import { cn } from "@viktorbarzin/ui";

import { KindChip, PriceLabel } from "#/components/price-bits";
import { ProductPhoto } from "#/components/product-photo";
import { priceTypeName, sizeWords } from "#/lib/explore-labels";
import type { PriceRow } from "#/lib/explore-rows";
import { activeSort } from "#/lib/explore-url";
import { currencyCountry, money, perUnit, shortDate } from "#/lib/format";
import type { Language, MessageKey, Translate } from "#/lib/i18n";
import type { SortKey, View } from "#/lib/view";
import { SortHeader } from "./controls";

const COLUMNS: ReadonlyArray<{
	sort: SortKey;
	label: MessageKey;
	align?: "right";
}> = [
	{ sort: "product", label: "explore.col.product" },
	{ sort: "chain", label: "explore.col.chain" },
	{ sort: "amount", label: "explore.col.price", align: "right" },
	{ sort: "unitPrice", label: "explore.col.unitPrice", align: "right" },
	{ sort: "type", label: "explore.col.type" },
	{ sort: "category", label: "explore.col.category" },
	{ sort: "kind", label: "explore.col.kind" },
	{ sort: "source", label: "explore.col.source" },
	{ sort: "lastSeen", label: "explore.col.seen" },
];

export function PriceTable({
	view,
	rows,
	categoryName,
	language,
	t,
	onSort,
}: {
	view: View;
	rows: readonly PriceRow[];
	categoryName: (slug: string) => string;
	language: Language;
	t: Translate;
	onSort: (by: SortKey) => void;
}) {
	const sort = activeSort(view);
	return (
		<>
			<PriceCards
				rows={rows}
				categoryName={categoryName}
				language={language}
				t={t}
			/>
			<div className="hidden overflow-x-auto rounded-lg border-2 border-foreground/80 bg-card sm:block">
				<table
					data-testid="explore-table"
					className="w-full border-collapse text-sm"
				>
					<thead>
						<tr>
							{COLUMNS.map((c) => (
								<SortHeader
									key={c.sort}
									label={t(c.label)}
									align={c.align}
									active={sort?.by === c.sort ? sort.dir : null}
									onSort={() => onSort(c.sort)}
								/>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((r) => {
							const country = currencyCountry(r.currency);
							return (
								<tr
									key={r.priceId}
									data-testid="explore-row"
									data-price-id={r.priceId}
									data-stale={r.stale}
									className={cn(
										"border-b border-dashed align-top last:border-b-0 hover:bg-muted/50",
										r.stale && "text-muted-foreground opacity-60 grayscale",
									)}
								>
									<td className="max-w-80 px-2.5 py-2">
										<span className="flex items-start gap-2.5">
											<ProductPhoto
												src={r.imageUrl}
												label={
													r.category ? categoryName(r.category) : r.productName
												}
												size="sm"
											/>
											<span className="min-w-0">
												<Link
													to="/products/$productId"
													params={{ productId: r.productId }}
													data-testid="row-product"
													className="font-medium underline-offset-2 hover:underline"
												>
													{r.productName}
												</Link>
												<span className="block text-xs text-muted-foreground">
													{[r.brand, sizeWords(r.sizeLabel, language)]
														.filter(Boolean)
														.join(" · ")}
												</span>
											</span>
										</span>
									</td>
									<td className="px-2.5 py-2 whitespace-nowrap">
										<span
											data-testid="row-chain"
											className="font-heading font-bold uppercase"
										>
											{r.chainName}
										</span>
										<span className="block text-xs text-muted-foreground">
											{r.storeName ?? t("explore.allChains")}
										</span>
									</td>
									<td className="tabular-nums px-2.5 py-2 text-right whitespace-nowrap">
										{money(r.amountMinor, country, language)}
									</td>
									<td
										data-testid="row-unit-price"
										className="tabular-nums px-2.5 py-2 text-right font-bold whitespace-nowrap"
									>
										{perUnit(r.unitPriceMinor, r.unit, r.currency, language)}
									</td>
									<td className="px-2.5 py-2">{priceTypeName(r, language)}</td>
									<td className="px-2.5 py-2 text-muted-foreground">
										{r.category ? categoryName(r.category) : "-"}
									</td>
									<td className="px-2.5 py-2">
										<KindChip kind={r.kind}>
											{t(`explore.kind.${r.kind}`)}
										</KindChip>
									</td>
									<td className="px-2.5 py-2">
										<span className="text-xs">{r.source}</span>
										<RowLabels row={r} t={t} />
									</td>
									<td className="tabular-nums px-2.5 py-2 text-xs whitespace-nowrap text-muted-foreground">
										<Seen row={r} language={language} t={t} testId="row-seen" />
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</>
	);
}

/** The day the Price was last seen; the day it was first seen on hover. */
function Seen({
	row,
	language,
	t,
	testId,
}: {
	row: PriceRow;
	language: Language;
	t: Translate;
	testId?: string;
}) {
	const last = row.lastSeen ?? row.seenFrom;
	return (
		<time
			data-testid={testId}
			dateTime={last}
			title={t("explore.seenFirst", { day: shortDate(row.seenFrom, language) })}
		>
			{shortDate(last, language)}
		</time>
	);
}

function RowLabels({
	row,
	t,
	idPrefix = "",
}: {
	row: PriceRow;
	t: Translate;
	/** The phone cards prefix their test ids, so the hidden layout never doubles the table's. */
	idPrefix?: string;
}) {
	const id = (name: string) => `${idPrefix}${name}`;
	if (!row.online && !row.stale && !row.mayIncludeCard && !row.suspect)
		return null;
	return (
		<span className="mt-1 flex flex-wrap gap-1">
			{row.online ? (
				<PriceLabel testId={id("label-online")} tone="online">
					{t("label.online")}
				</PriceLabel>
			) : null}
			{row.stale ? (
				<PriceLabel testId={id("label-stale")} tone="stale">
					{t("label.stale")}
				</PriceLabel>
			) : null}
			{row.mayIncludeCard ? (
				<PriceLabel testId={id("label-card")} tone="card">
					{t("label.mayNeedCard")}
				</PriceLabel>
			) : null}
			{row.suspect ? (
				<span title={t("explore.suspectHelp")}>
					<PriceLabel testId={id("label-suspect")} tone="stale">
						{t("explore.suspectLabel")}
					</PriceLabel>
				</span>
			) : null}
		</span>
	);
}

/** The phone layout: one card per Price, unit price first. */
function PriceCards({
	rows,
	categoryName,
	language,
	t,
}: {
	rows: readonly PriceRow[];
	categoryName: (slug: string) => string;
	language: Language;
	t: Translate;
}) {
	return (
		<ul data-testid="explore-cards" className="flex flex-col gap-2 sm:hidden">
			{rows.map((r) => {
				const country = currencyCountry(r.currency);
				return (
					<li
						key={r.priceId}
						data-stale={r.stale}
						className={cn(
							"flex gap-3 rounded-lg border-2 border-foreground/80 bg-card p-3",
							r.stale && "text-muted-foreground opacity-60 grayscale",
						)}
					>
						<ProductPhoto
							src={r.imageUrl}
							label={r.category ? categoryName(r.category) : r.productName}
						/>
						<div className="min-w-0 flex-1">
							<div className="flex items-baseline justify-between gap-3">
								<span className="tabular-nums text-lg font-bold">
									{perUnit(r.unitPriceMinor, r.unit, r.currency, language)}
								</span>
								<span className="tabular-nums text-sm whitespace-nowrap">
									{money(r.amountMinor, country, language)}
								</span>
							</div>
							<div className="mt-1 flex items-baseline justify-between gap-3">
								<span className="font-heading font-bold uppercase">
									{r.chainName}
								</span>
								<KindChip kind={r.kind}>{t(`explore.kind.${r.kind}`)}</KindChip>
							</div>
							<Link
								to="/products/$productId"
								params={{ productId: r.productId }}
								className="mt-1 block font-medium underline-offset-2 hover:underline"
							>
								{r.productName}
							</Link>
							<span className="block text-xs text-muted-foreground">
								{[
									r.brand,
									sizeWords(r.sizeLabel, language),
									priceTypeName(r, language),
									r.category ? categoryName(r.category) : null,
								]
									.filter((x) => x && x !== "-")
									.join(" · ")}
							</span>
							<span className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
								<span>{r.storeName ?? t("explore.allChains")}</span>
								<Seen row={r} language={language} t={t} />
							</span>
							<RowLabels row={r} t={t} idPrefix="card-" />
						</div>
					</li>
				);
			})}
		</ul>
	);
}
