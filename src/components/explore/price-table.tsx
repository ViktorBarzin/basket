/**
 * The Prices tab (explore.filters, fresh.stale-after-limit): one row per
 * Price interval, column headers sort the View. Stale rows are greyed and
 * labelled; Online prices and gov-file Promo prices that may need a card
 * say so.
 */
import { Link } from "@tanstack/react-router";

import { KindChip, Label } from "#/components/price-bits";
import type { PriceRow } from "#/lib/explore-rows";
import { activeSort } from "#/lib/explore-url";
import { currencyCountry, money, perUnit, shortDate } from "#/lib/format";
import type { Language, MessageKey, Translate } from "#/lib/i18n";
import { cn } from "#/lib/utils";
import type { SortKey, View } from "#/lib/view";
import { SortHeader } from "./controls";

const COLUMNS: ReadonlyArray<{
	sort: SortKey;
	label: MessageKey;
	align?: "right";
}> = [
	{ sort: "product", label: "explore.col.product" },
	{ sort: "chain", label: "explore.col.chain" },
	{ sort: "type", label: "explore.col.type" },
	{ sort: "category", label: "explore.col.category" },
	{ sort: "kind", label: "explore.col.kind" },
	{ sort: "amount", label: "explore.col.price", align: "right" },
	{ sort: "unitPrice", label: "explore.col.unitPrice", align: "right" },
	{ sort: "source", label: "explore.col.source" },
	{ sort: "seenFrom", label: "explore.col.seen" },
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
		<div className="overflow-x-auto rounded-lg border-2 border-foreground/80 bg-paper">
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
									r.stale && "text-stale opacity-60 grayscale",
								)}
							>
								<td className="max-w-72 px-2.5 py-2">
									<Link
										to="/products/$productId"
										params={{ productId: r.productId }}
										data-testid="row-product"
										className="font-medium underline-offset-2 hover:underline"
									>
										{r.productName}
									</Link>
									<span className="block text-xs text-muted-foreground">
										{[r.brand, r.sizeLabel].filter(Boolean).join(" · ")}
									</span>
								</td>
								<td className="px-2.5 py-2 whitespace-nowrap">
									<span
										data-testid="row-chain"
										className="font-display font-bold uppercase"
									>
										{r.chainName}
									</span>
									<span className="block text-xs text-muted-foreground">
										{r.storeName ?? t("explore.allChains")}
									</span>
								</td>
								<td className="px-2.5 py-2">{r.typeName ?? "-"}</td>
								<td className="px-2.5 py-2 text-muted-foreground">
									{r.category ? categoryName(r.category) : "-"}
								</td>
								<td className="px-2.5 py-2">
									<KindChip kind={r.kind}>
										{t(`explore.kind.${r.kind}`)}
									</KindChip>
								</td>
								<td className="figures px-2.5 py-2 text-right whitespace-nowrap">
									{money(r.amountMinor, country, language)}
								</td>
								<td
									data-testid="row-unit-price"
									className="figures px-2.5 py-2 text-right font-bold whitespace-nowrap"
								>
									{perUnit(r.unitPriceMinor, r.unit, r.currency, language)}
								</td>
								<td className="px-2.5 py-2">
									<span className="text-xs">{r.source}</span>
									<span className="mt-1 flex flex-wrap gap-1">
										{r.online ? (
											<Label testId="label-online" tone="online">
												{t("label.online")}
											</Label>
										) : null}
										{r.stale ? (
											<Label testId="label-stale" tone="stale">
												{t("label.stale")}
											</Label>
										) : null}
										{r.mayIncludeCard ? (
											<Label testId="label-card" tone="card">
												{t("label.mayNeedCard")}
											</Label>
										) : null}
									</span>
								</td>
								<td className="figures px-2.5 py-2 text-xs whitespace-nowrap text-muted-foreground">
									<time dateTime={r.seenFrom}>
										{shortDate(r.seenFrom, language)}
									</time>
									{r.seenTo ? (
										<>
											{" → "}
											<time dateTime={r.seenTo}>
												{shortDate(r.seenTo, language)}
											</time>
										</>
									) : null}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}
