/**
 * The Price index grid (index.per-chain-per-category, index.like-for-like,
 * index.cards-toggle): Categories as rows, Chains as columns. Each cell is
 * the Chain's total for the Category's shared Product types, "+8%" against
 * the cheapest and its coverage. The cheapest cell wears the yellow shelf
 * tag; a Chain under the coverage bar is greyed and not ranked.
 */
import type { CSSProperties } from "react";

import type { PriceIndexRow } from "#/lib/explore-rows";
import { currencyCountry, money, shortDate } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";
import { cn } from "#/lib/utils";

interface CategoryLine {
	slug: string;
	name: string;
	cells: Map<string, PriceIndexRow>;
	ranked: boolean;
}

export function IndexGrid({
	rows,
	today,
	categoryName,
	language,
	t,
	onOpen,
}: {
	rows: readonly PriceIndexRow[];
	/** The day the Shopper asked for, today in the Country. */
	today: string;
	categoryName: (slug: string, fallback: string) => string;
	language: Language;
	t: Translate;
	onOpen: (category: string, chain: string) => void;
}) {
	const chains = [
		...new Map(rows.map((r) => [r.chain, r.chainName])).entries(),
	].sort((a, b) => a[1].localeCompare(b[1]));
	const lines: CategoryLine[] = [];
	const bySlug = new Map<string, CategoryLine>();
	for (const r of rows) {
		let line = bySlug.get(r.category);
		if (!line) {
			line = {
				slug: r.category,
				name: categoryName(r.category, r.categoryName),
				cells: new Map(),
				ranked: false,
			};
			bySlug.set(r.category, line);
			lines.push(line);
		}
		line.cells.set(r.chain, r);
		if (r.ranked) line.ranked = true;
	}
	const day = rows[0]?.day;

	return (
		<section className="flex flex-col gap-3">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<p className="max-w-prose text-sm text-muted-foreground">
					{t("explore.indexLead")}
				</p>
				{day && day < today ? (
					<p
						data-testid="index-as-of"
						className="figures rounded-sm border border-dashed border-stale px-2 py-0.5 text-xs text-stale"
					>
						{t("explore.asOf", { day: shortDate(day, language) })}
					</p>
				) : null}
			</div>
			<div className="overflow-x-auto rounded-lg border-2 border-foreground/80 bg-paper shadow-[4px_4px_0_var(--foreground)]">
				<table
					data-testid="index-grid"
					className="w-full border-collapse text-sm"
				>
					<thead>
						<tr>
							<th
								scope="col"
								className="sticky left-0 z-[2] border-b-2 border-foreground bg-paper px-3 py-2.5 text-left font-display text-xs font-bold tracking-wide uppercase"
							>
								{t("explore.col.category")}
							</th>
							{chains.map(([key, name]) => (
								<th
									key={key}
									scope="col"
									data-chain={key}
									className="border-b-2 border-foreground px-2 py-2.5 text-center font-display text-sm font-bold tracking-tight whitespace-nowrap uppercase"
								>
									{name}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{lines.map((line, i) => (
							<tr
								key={line.slug}
								data-testid="index-row"
								data-category={line.slug}
								className="rise border-b border-dashed last:border-b-0"
								style={{ "--i": Math.min(i, 12) } as CSSProperties}
							>
								<th
									scope="row"
									className="sticky left-0 z-[1] bg-paper px-3 py-2 text-left align-middle"
								>
									<span className="block font-display text-base leading-tight font-bold">
										{line.name}
									</span>
									{line.ranked ? null : (
										<span
											data-testid="too-few"
											className="block text-[11px] font-normal text-muted-foreground"
										>
											{t("explore.tooFew")}
										</span>
									)}
								</th>
								{chains.map(([key, name]) => {
									const cell = line.cells.get(key);
									return (
										<td key={key} className="p-1 align-middle">
											{cell ? (
												<IndexCell
													cell={cell}
													chainName={name}
													categoryName={line.name}
													language={language}
													t={t}
													onOpen={() => onOpen(line.slug, key)}
												/>
											) : (
												<span className="block text-center text-muted-foreground/60">
													·
												</span>
											)}
										</td>
									);
								})}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}

function IndexCell({
	cell,
	chainName,
	categoryName,
	language,
	t,
	onOpen,
}: {
	cell: PriceIndexRow;
	chainName: string;
	categoryName: string;
	language: Language;
	t: Translate;
	onOpen: () => void;
}) {
	const country = currencyCountry(cell.currency);
	const coverage = {
		n: String(cell.typesPriced),
		m: String(cell.typesInCategory),
	};
	const pct =
		cell.vsCheapestPct !== null && cell.vsCheapestPct > 0
			? `+${Math.round(cell.vsCheapestPct)}%`
			: null;
	return (
		<button
			type="button"
			data-testid="index-cell"
			data-chain={cell.chain}
			data-category={cell.category}
			data-ranked={cell.ranked}
			data-cheapest={cell.cheapest}
			data-card={cell.usesCardPrices}
			aria-label={`${chainName}, ${categoryName}`}
			onClick={onOpen}
			className={cn(
				"group relative flex w-full min-w-28 flex-col items-center gap-0.5 rounded-md px-2 py-2 text-center transition-[transform,box-shadow] hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-foreground",
				cell.cheapest
					? "bg-tag text-tag-foreground shadow-[2px_2px_0_var(--foreground)]"
					: cell.ranked
						? "border border-border bg-background hover:border-foreground/60"
						: "border border-dashed border-stale/60 text-stale opacity-70 hover:opacity-100",
			)}
		>
			{cell.cheapest ? (
				<span
					data-testid="cheapest-badge"
					className="absolute -top-2 -right-1 rotate-3 rounded-sm bg-foreground px-1.5 py-px text-[10px] font-bold tracking-wider text-background uppercase"
				>
					{t("explore.cheapest")}
				</span>
			) : null}
			<span
				data-testid="index-total"
				className="figures text-base leading-tight font-bold"
			>
				{cell.totalMinor !== null && cell.ranked
					? money(cell.totalMinor, country, language)
					: "-"}
			</span>
			<span className="flex items-center gap-1 text-[11px]">
				{pct ? <span className="figures font-semibold">{pct}</span> : null}
				{cell.usesCardPrices ? (
					<span
						data-testid="card-mark"
						className="rounded-sm border border-card-price px-1 text-[10px] font-semibold text-card-price uppercase"
					>
						{t("explore.card")}
					</span>
				) : null}
			</span>
			<span
				data-testid="coverage"
				className={cn(
					"figures text-[11px]",
					cell.cheapest ? "opacity-80" : "text-muted-foreground",
				)}
			>
				{cell.ranked
					? t("explore.coverage", coverage)
					: t("explore.covers", coverage)}
			</span>
		</button>
	);
}
