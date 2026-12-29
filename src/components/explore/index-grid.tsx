/**
 * The Price index grid (index.per-chain-per-category, index.like-for-like,
 * index.cards-toggle): Categories as rows, Chains as columns. Each cell is
 * the Chain's total for the Category's shared Product types at a typical
 * size, "+8%" against the cheapest and its coverage; the row says how many
 * shared items the totals compare. The cheapest cell wears the yellow shelf
 * tag; a Chain under the coverage bar is greyed and not ranked. A row with
 * one Chain over the bar shows its total and says it has nothing to beat. On a phone
 * each Category is a card with its Chains ranked, so no Chain is off-screen.
 * Under the grid, a legend says what "-" and a row with no totals mean, and
 * a line names the Chains left out because their Prices are stale.
 */
import { Link } from "@tanstack/react-router";
import { cn } from "@viktorbarzin/ui";
import type { CSSProperties } from "react";

import type { PriceIndexRow } from "#/lib/explore-rows";
import { currencyCountry, money, shortDate } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";

/** A Chain the index leaves out because all its Prices are stale. */
export interface StaleChain {
	chain: string;
	chainName: string;
	lastSeen: string | null;
}

interface CategoryLine {
	slug: string;
	name: string;
	cells: Map<string, PriceIndexRow>;
	/** How many Chains the row ranks; one alone has a total and no rank. */
	ranked: number;
	/** The shared Product types the ranked totals cover. */
	shared: number;
}

export function IndexGrid({
	rows,
	today,
	categoryName,
	language,
	t,
	onOpen,
	staleChains = [],
}: {
	rows: readonly PriceIndexRow[];
	/** The day the Shopper asked for, today in the Country. */
	today: string;
	categoryName: (slug: string, fallback: string) => string;
	language: Language;
	t: Translate;
	/** Opens the cell's Prices; `shared` names the types its total covers. */
	onOpen: (category: string, chain: string, shared: readonly string[]) => void;
	/** Chains left out because their Prices are stale. */
	staleChains?: readonly StaleChain[];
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
				ranked: 0,
				shared: 0,
			};
			bySlug.set(r.category, line);
			lines.push(line);
		}
		line.cells.set(r.chain, r);
		if (r.ranked) {
			line.ranked += 1;
			line.shared = r.sharedTypes;
		}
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
						className="tabular-nums rounded-sm border border-dashed border-muted-foreground px-2 py-0.5 text-xs text-muted-foreground"
					>
						{t("explore.asOf", { day: shortDate(day, language) })}
					</p>
				) : null}
			</div>
			<IndexCards
				lines={lines}
				chains={chains}
				language={language}
				t={t}
				onOpen={onOpen}
			/>
			{chains.length > 3 ? (
				<p
					aria-hidden="true"
					className="hidden text-right text-xs text-muted-foreground sm:block lg:hidden"
				>
					{t("explore.scrollMore")} &rarr;
				</p>
			) : null}
			<div className="hidden overflow-x-auto rounded-lg border-2 border-foreground/80 bg-card shadow-[4px_4px_0_var(--foreground)] sm:block">
				<table
					data-testid="index-grid"
					className="w-full border-collapse text-sm"
				>
					<thead>
						<tr>
							<th
								scope="col"
								className="sticky left-0 z-[2] border-b-2 border-foreground bg-card px-3 py-2.5 text-left font-heading text-xs font-bold tracking-wide uppercase"
							>
								{t("explore.col.category")}
							</th>
							{chains.map(([key, name]) => (
								<th
									key={key}
									scope="col"
									data-chain={key}
									className="border-b-2 border-foreground px-2 py-2.5 text-center font-heading text-sm font-bold tracking-tight whitespace-nowrap uppercase"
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
									className="sticky left-0 z-[1] bg-card px-3 py-2 text-left align-middle"
								>
									<span className="block font-heading text-base leading-tight font-bold">
										{line.name}
									</span>
									<SharedNote line={line} t={t} />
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
													onOpen={() => onOpen(line.slug, key, cell.shared)}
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
			<IndexNotes
				staleChains={staleChains}
				shown={new Set(chains.map(([key]) => key))}
				language={language}
				t={t}
			/>
		</section>
	);
}

/** What "-" and a row with no totals mean, and the Chains left out as stale. */
function IndexNotes({
	staleChains,
	shown,
	language,
	t,
}: {
	staleChains: readonly StaleChain[];
	shown: ReadonlySet<string>;
	language: Language;
	t: Translate;
}) {
	const leftOut = staleChains.filter((c) => !shown.has(c.chain));
	return (
		<footer className="flex flex-col gap-1 text-xs text-muted-foreground">
			{leftOut.length > 0 ? (
				<p data-testid="stale-chains" className="text-sm text-muted-foreground">
					{t("explore.staleChains", {
						chains: leftOut
							.map((c) =>
								c.lastSeen
									? t("explore.staleChain", {
											chain: c.chainName,
											day: shortDate(c.lastSeen, language),
										})
									: t("explore.staleChainNever", { chain: c.chainName }),
							)
							.join(", "),
					})}{" "}
					<Link
						to="/sources"
						data-testid="stale-chains-sources"
						className="font-semibold underline underline-offset-4"
					>
						{t("explore.seeSources")}
					</Link>
				</p>
			) : null}
			<ul data-testid="index-legend" className="flex flex-col gap-0.5">
				<li>{t("explore.legendDash")}</li>
				<li>{t("explore.legendShared")}</li>
			</ul>
		</footer>
	);
}

function SharedNote({ line, t }: { line: CategoryLine; t: Translate }) {
	if (line.ranked === 1)
		return (
			<span
				data-testid="only-chain"
				className="block text-[11px] font-normal text-muted-foreground"
			>
				{t("explore.onlyChain", { n: String(line.shared) })}
			</span>
		);
	return line.ranked > 1 ? (
		<span
			data-testid="shared-items"
			className="tabular-nums block text-[11px] font-normal text-muted-foreground"
		>
			{t("explore.sharedItems", { n: String(line.shared) })}
		</span>
	) : (
		<span
			data-testid="too-few"
			className="block text-[11px] font-normal text-muted-foreground"
		>
			{t("explore.tooFew")}
		</span>
	);
}

/** One card per Category with its Chains ranked: the phone layout. */
function IndexCards({
	lines,
	chains,
	language,
	t,
	onOpen,
}: {
	lines: readonly CategoryLine[];
	chains: ReadonlyArray<[string, string]>;
	language: Language;
	t: Translate;
	onOpen: (category: string, chain: string, shared: readonly string[]) => void;
}) {
	const order = (r: PriceIndexRow) => r.rank ?? Number.POSITIVE_INFINITY;
	return (
		<ol data-testid="index-cards" className="flex flex-col gap-3 sm:hidden">
			{lines.map((line) => {
				const cells = chains
					.map(([key]) => line.cells.get(key))
					.filter((c): c is PriceIndexRow => c !== undefined)
					.sort(
						(a, b) =>
							order(a) - order(b) || a.chainName.localeCompare(b.chainName),
					);
				return (
					<li
						key={line.slug}
						data-testid="index-card"
						data-category={line.slug}
						className="rounded-lg border-2 border-foreground/80 bg-card p-3"
					>
						<h3 className="font-heading text-base leading-tight font-bold">
							{line.name}
						</h3>
						<SharedNote line={line} t={t} />
						<ul className="mt-2 flex flex-col gap-1">
							{cells.map((cell) => (
								<li key={cell.chain}>
									<IndexCardRow
										cell={cell}
										language={language}
										t={t}
										onOpen={() => onOpen(line.slug, cell.chain, cell.shared)}
									/>
								</li>
							))}
						</ul>
					</li>
				);
			})}
		</ol>
	);
}

function IndexCardRow({
	cell,
	language,
	t,
	onOpen,
}: {
	cell: PriceIndexRow;
	language: Language;
	t: Translate;
	onOpen: () => void;
}) {
	const coverage = {
		n: String(cell.typesPriced),
		m: String(cell.typesInCategory),
	};
	return (
		<button
			type="button"
			data-chain={cell.chain}
			data-cheapest={cell.cheapest}
			onClick={onOpen}
			className={cn(
				"flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm",
				cell.cheapest
					? "bg-tag font-bold text-tag-foreground"
					: cell.ranked
						? "hover:bg-muted"
						: "text-muted-foreground opacity-70",
			)}
		>
			<span className="font-heading font-bold uppercase">
				{cell.chainName}
				{cell.cheapest ? (
					<span className="ml-1.5 rounded-sm bg-foreground px-1 py-px text-[10px] tracking-wider text-background">
						{t("explore.cheapest")}
					</span>
				) : null}
			</span>
			<span className="tabular-nums flex items-baseline gap-2 text-right">
				{cell.ranked && cell.totalMinor !== null ? (
					<>
						{cell.vsCheapestPct ? (
							<span className="text-xs">
								+{Math.round(cell.vsCheapestPct)}%
							</span>
						) : null}
						{money(cell.totalMinor, currencyCountry(cell.currency), language)}
					</>
				) : (
					<span className="text-xs">{t("explore.covers", coverage)}</span>
				)}
			</span>
		</button>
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
						: "border border-dashed border-muted-foreground/60 text-muted-foreground opacity-70 hover:opacity-100",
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
				className="tabular-nums text-base leading-tight font-bold"
			>
				{cell.totalMinor !== null && cell.ranked
					? money(cell.totalMinor, country, language)
					: "-"}
			</span>
			<span className="flex items-center gap-1 text-[11px]">
				{pct ? <span className="tabular-nums font-semibold">{pct}</span> : null}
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
					"tabular-nums text-[11px]",
					cell.cheapest ? "opacity-80" : "text-muted-foreground",
				)}
			>
				{t("explore.covers", coverage)}
			</span>
		</button>
	);
}
