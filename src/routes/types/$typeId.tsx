import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cn, NativeSelect, NativeSelectOption } from "@viktorbarzin/ui";
import type { CSSProperties } from "react";

import { app } from "#/app.config";
import { TypeHistoryChart } from "#/components/explore/type-history-chart";
import { Page, PageTitle } from "#/components/page";
import {
	KindChip,
	kindLabel,
	PriceLabel,
	staleReasonText,
} from "#/components/price-bits";
import { ProductPhoto } from "#/components/product-photo";
import { COUNTRIES } from "#/components/type-search";
import { todayIn } from "#/lib/dates";
import {
	bandText,
	type CountryCode,
	money,
	shortDate,
	sizeText,
	unitPrice,
} from "#/lib/format";
import {
	type Language,
	type Translate,
	typeName,
	useLanguage,
} from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { categoryKeys, exploreKeys, priceKeys } from "#/lib/query-keys";
import { listCategories } from "#/server/categories.functions";
import { getTypeHistory } from "#/server/explore.functions";
import { getTypeComparison } from "#/server/prices.functions";

const HISTORY_DAYS = 90;

interface TypeSearch {
	country?: CountryCode;
	store?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Comparison = NonNullable<Awaited<ReturnType<typeof getTypeComparison>>>;
type Row = Comparison["rows"][number];

function comparisonQuery(
	typeId: string,
	country: CountryCode,
	storeId: string | undefined,
) {
	return queryOptions({
		queryKey: priceKeys.comparison(typeId, country, storeId),
		queryFn: () =>
			getTypeComparison({
				data: { typeId, country, ...(storeId ? { storeId } : {}) },
			}),
	});
}

/**
 * One Product type's Prices (contracts/ui.md): one row per Chain (UK) or
 * per Store (BG), ranked by unit price within the size band, the Chain's or
 * Store's other Products under it; stale Prices and Products outside the
 * band listed apart and never ranked.
 */
export const Route = createFileRoute("/types/$typeId")({
	validateSearch: (search: Record<string, unknown>): TypeSearch => ({
		...(search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {}),
		...(typeof search.store === "string" && UUID.test(search.store)
			? { store: search.store }
			: {}),
	}),
	loaderDeps: ({ search }) => ({
		country: search.country ?? "GB",
		store: search.store,
	}),
	loader: async ({ context, params, deps, location }) => {
		const status = await memberAccess(location.href);
		if (!UUID.test(params.typeId)) return { status };
		await context.queryClient.ensureQueryData(
			comparisonQuery(params.typeId, deps.country, deps.store),
		);
		return { status };
	},
	component: TypePage,
});

function TypePage() {
	const { status } = Route.useLoaderData();
	const { typeId } = Route.useParams();
	const search = Route.useSearch();
	const country = search.country ?? "GB";
	const { language, t } = useLanguage();
	const valid = UUID.test(typeId);
	const comparison = useQuery({
		...comparisonQuery(typeId, country, search.store),
		enabled: valid,
		refetchInterval: status.realtime ? false : app.pollMs,
		placeholderData: (previous) => previous,
	});

	return (
		<Page>
			<Link
				to="/types"
				search={{ country }}
				className="self-start text-sm text-muted-foreground hover:text-foreground"
			>
				&larr; {t("types.title")}
			</Link>
			{!valid || (comparison.isSuccess && comparison.data === null) ? (
				<p role="alert">{t("type.notFound")}</p>
			) : comparison.isError ? (
				<p role="alert">{t("error.load")}</p>
			) : !comparison.data ? (
				<p className="text-muted-foreground">{t("search.loading")}</p>
			) : (
				<TypeView
					data={comparison.data}
					country={country}
					storeId={search.store}
					language={language}
					t={t}
				/>
			)}
		</Page>
	);
}

function TypeView({
	data,
	country,
	storeId,
	language,
	t,
}: {
	data: Comparison;
	country: CountryCode;
	storeId: string | undefined;
	language: Language;
	t: Translate;
}) {
	const navigate = Route.useNavigate();
	const categories = useQuery({
		queryKey: categoryKeys.list(),
		queryFn: () => listCategories(),
	});
	const history = useQuery({
		queryKey: exploreKeys.typeHistory(data.type.id, country, HISTORY_DAYS),
		queryFn: () =>
			getTypeHistory({
				data: { typeId: data.type.id, country, days: HISTORY_DAYS },
			}),
	});
	const category = categories.data?.find((c) =>
		c.types.some((type) => type.id === data.type.id),
	);
	const scopeOf = (row: Row) =>
		row.store ? `store:${row.store.id}` : `chain:${row.chain.id}`;
	const others = new Map<string, Row[]>();
	for (const row of data.rows)
		if (!row.best)
			others.set(scopeOf(row), [...(others.get(scopeOf(row)) ?? []), row]);
	const best = data.rows.filter((row) => row.best);

	return (
		<>
			<header className="flex flex-col gap-3">
				<div className="flex items-center gap-3">
					<ProductPhoto
						src={data.type.imageUrl}
						label={
							category
								? language === "bg"
									? category.nameBg
									: category.nameEn
								: typeName(data.type, language)
						}
						size="lg"
					/>
					<PageTitle
						className="min-w-0 flex-1"
						title={typeName(data.type, language)}
					/>
				</div>
				<p className="text-sm text-muted-foreground">
					{t("type.band")}:{" "}
					<span className="tabular-nums text-foreground">
						{bandText(
							{
								min: data.type.bandMin,
								max: data.type.bandMax,
								unit: data.type.unit,
							},
							language,
						)}
					</span>
					{" · "}
					{t("type.ranked")}
				</p>
				<p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
					<span>
						{t("type.category")}:{" "}
						<span data-testid="type-category" className="text-foreground">
							{category
								? language === "bg"
									? category.nameBg
									: category.nameEn
								: "..."}
						</span>{" "}
						<Link
							to="/categories"
							hash={`type-${data.type.id}`}
							data-testid="change-category"
							className="underline underline-offset-2 hover:text-foreground"
						>
							{t("type.changeCategory")}
						</Link>
					</span>
					<Link
						to="/explore"
						search={{
							show: "prices",
							countries: [country],
							types: [data.type.slug],
						}}
						data-testid="type-explore"
						className="font-medium text-foreground underline underline-offset-2"
					>
						{t("explore.seeInExplore")}
					</Link>
				</p>
				<nav aria-label={t("country.label")} className="flex gap-1.5">
					{COUNTRIES.map((code) => (
						<Link
							key={code}
							to="/types/$typeId"
							params={{ typeId: data.type.id }}
							search={{ country: code }}
							aria-current={code === country ? "page" : undefined}
							className={cn(
								"rounded-full border px-3 py-1 text-sm font-medium",
								code === country
									? "border-foreground bg-foreground text-background"
									: "bg-card text-muted-foreground hover:text-foreground",
							)}
						>
							{t(`country.${code}`)}
						</Link>
					))}
				</nav>
				{data.stores.length > 0 ? (
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium">{t("type.store")}</span>
						<NativeSelect
							data-testid="store-picker"
							value={storeId ?? ""}
							onChange={(event) =>
								navigate({
									search: {
										country,
										...(event.target.value
											? { store: event.target.value }
											: {}),
									},
									replace: true,
								})
							}
							className="w-full"
						>
							<NativeSelectOption value="">
								{t("type.allStores")}
							</NativeSelectOption>
							{data.stores.map((s) => (
								<NativeSelectOption key={s.id} value={s.id}>
									{s.chain}, {s.name}
								</NativeSelectOption>
							))}
						</NativeSelect>
					</label>
				) : null}
			</header>

			{best.length === 0 ? (
				<p
					data-testid="type-rows-empty"
					className="rounded-lg border border-dashed p-4 text-muted-foreground"
				>
					{t("type.none")}
				</p>
			) : (
				<ol data-testid="type-rows" className="flex flex-col gap-3">
					{best.map((row, i) => (
						<RankedRow
							key={`${scopeOf(row)}|${row.product.id}`}
							row={row}
							rank={i + 1}
							others={others.get(scopeOf(row)) ?? []}
							country={country}
							language={language}
							t={t}
						/>
					))}
				</ol>
			)}

			<section className="flex flex-col gap-2 rounded-lg border bg-card p-3.5">
				<h2 className="font-heading text-base font-bold tracking-wide uppercase">
					{t("explore.history")}
				</h2>
				{history.data ? (
					<TypeHistoryChart
						history={history.data}
						unit={data.type.unit}
						country={country}
						today={todayIn(country === "BG" ? "Europe/Sofia" : "Europe/London")}
						days={HISTORY_DAYS}
						language={language}
						t={t}
					/>
				) : (
					<p className="text-sm text-muted-foreground">{t("search.loading")}</p>
				)}
			</section>

			{data.outsideBand.length > 0 ? (
				<ApartList
					testId="outside-band"
					rowTestId="outside-row"
					title={t("type.outside")}
					lead={t("type.outsideLead")}
					rows={data.outsideBand}
					country={country}
					language={language}
					t={t}
				/>
			) : null}
			{data.stale.length > 0 ? (
				<ApartList
					testId="stale-rows"
					rowTestId="stale-row"
					title={t("type.stale")}
					lead={t("type.staleLead")}
					reason={(row) =>
						row.staleReason ? staleReasonText(row.staleReason, t) : null
					}
					rows={data.stale}
					country={country}
					language={language}
					t={t}
				/>
			) : null}
		</>
	);
}

function RankedRow({
	row,
	rank,
	others,
	country,
	language,
	t,
}: {
	row: Row;
	rank: number;
	others: Row[];
	country: CountryCode;
	language: Language;
	t: Translate;
}) {
	const first = rank === 1;
	return (
		<li
			data-testid="type-row"
			data-chain={row.chain.slug}
			className="rise overflow-hidden rounded-lg border bg-card shadow-[0_1px_0_var(--border)]"
			style={{ "--i": Math.min(rank - 1, 12) } as CSSProperties}
		>
			<div className="flex gap-3 p-3.5">
				<span
					aria-hidden="true"
					className="tabular-nums w-6 shrink-0 pt-0.5 text-lg font-bold text-muted-foreground"
				>
					{rank}
				</span>
				<div className="flex min-w-0 flex-1 flex-col gap-1.5">
					<div className="flex items-start justify-between gap-3">
						<div className="min-w-0">
							<p className="font-heading text-lg leading-tight font-bold uppercase">
								{row.chain.name}
							</p>
							{row.store ? (
								<p className="text-xs text-muted-foreground">
									{row.store.name}
								</p>
							) : null}
						</div>
						<div
							className={cn(
								"shrink-0 rounded-sm px-2.5 py-1 text-right shadow-sm",
								first
									? "bg-tag text-tag-foreground"
									: "border bg-background text-foreground",
							)}
						>
							<p
								data-testid="unit-price"
								className="tabular-nums text-xl leading-tight font-bold"
							>
								{unitPrice(
									row.unitPriceMinor,
									row.product.size?.unit ?? "piece",
									country,
									language,
								)}
							</p>
							<p className="tabular-nums text-[11px] opacity-75">
								{money(row.amountMinor, country, language)}
							</p>
						</div>
					</div>
					<ProductLine row={row} language={language} />
					<PriceFacts row={row} country={country} language={language} t={t} />
				</div>
			</div>
			{others.length > 0 ? (
				<details className="border-t border-dashed px-3.5 py-2 text-sm">
					<summary className="cursor-pointer text-muted-foreground">
						{t("type.more")} {row.chain.name} ({others.length})
					</summary>
					<ul className="mt-2 flex flex-col gap-2">
						{others.map((other) => (
							<li
								key={other.product.id}
								data-testid="type-row-other"
								className="flex items-center justify-between gap-3"
							>
								<ProductLine row={other} language={language} />
								<span className="tabular-nums shrink-0">
									{unitPrice(
										other.unitPriceMinor,
										other.product.size?.unit ?? "piece",
										country,
										language,
									)}
								</span>
							</li>
						))}
					</ul>
				</details>
			) : null}
		</li>
	);
}

/** The Product with its photo (product.photo), linking to its page. */
function ProductLine({ row, language }: { row: Row; language: Language }) {
	const size = sizeText(row.product.size, language);
	return (
		<Link
			to="/products/$productId"
			params={{ productId: row.product.id }}
			className="group flex min-w-0 items-center gap-2.5 text-sm"
		>
			<ProductPhoto
				src={row.product.imageUrl}
				label={row.product.name}
				size="sm"
			/>
			<span className="min-w-0 underline-offset-2 group-hover:underline">
				<span data-testid="product-name">{row.product.name}</span>
				{size ? <span className="text-muted-foreground"> · {size}</span> : null}
			</span>
		</Link>
	);
}

/** Kind, the Card price beside it, labels, source and date seen. */
function PriceFacts({
	row,
	country,
	language,
	t,
}: {
	row: Row;
	country: CountryCode;
	language: Language;
	t: Translate;
}) {
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex flex-wrap items-center gap-1.5">
				<KindChip kind={row.kind}>
					{kindLabel(row.kind, row.chain.loyaltyCardName, t)}
				</KindChip>
				{row.kind === "promo" && row.validTo ? (
					<span className="text-[11px] text-muted-foreground">
						{t("price.until")} {shortDate(row.validTo, language)}
					</span>
				) : null}
				{row.card ? (
					<span className="inline-flex items-center gap-1">
						<KindChip kind="card">
							{kindLabel("card", row.chain.loyaltyCardName, t)}
						</KindChip>
						<span
							data-testid="card-price"
							className="tabular-nums text-xs font-semibold text-card-price"
						>
							{money(row.card.amountMinor, country, language)}
						</span>
					</span>
				) : null}
				{row.online ? (
					<PriceLabel testId="label-online" tone="online">
						{t("label.online")}
					</PriceLabel>
				) : null}
				{row.stale ? (
					<PriceLabel testId="label-stale" tone="stale">
						{t("label.stale")}
					</PriceLabel>
				) : null}
				{row.mayIncludeCard ? (
					<PriceLabel testId="label-card" tone="card">
						{t("label.mayNeedCard")}
					</PriceLabel>
				) : null}
			</div>
			<p className="text-[11px] text-muted-foreground">
				<span data-testid="price-source">{row.source.slug}</span>
				{" · "}
				{t("price.seen")}{" "}
				<time data-testid="price-seen" dateTime={row.seenOn}>
					{shortDate(row.seenOn, language)}
				</time>
			</p>
		</div>
	);
}

function ApartList({
	testId,
	rowTestId,
	title,
	lead,
	reason,
	rows,
	country,
	language,
	t,
}: {
	testId: string;
	rowTestId: string;
	title: string;
	lead: string;
	/** One line per row on why it is apart. */
	reason?: (row: Row) => string | null;
	rows: Row[];
	country: CountryCode;
	language: Language;
	t: Translate;
}) {
	return (
		<section data-testid={testId} className="flex flex-col gap-2 pt-2">
			<h2 className="font-heading text-base font-bold tracking-wide uppercase">
				{title}
			</h2>
			<p className="text-xs text-muted-foreground">{lead}</p>
			<ul className="flex flex-col divide-y divide-dashed rounded-lg border border-dashed">
				{rows.map((row) => (
					<li
						key={`${row.store?.id ?? row.chain.id}|${row.product.id}`}
						data-testid={rowTestId}
						className="flex flex-col gap-1.5 p-3 opacity-90"
					>
						<div className="flex items-baseline justify-between gap-3">
							<p className="font-heading font-bold uppercase">
								{row.chain.name}
								{row.store ? (
									<span className="font-sans text-xs font-normal normal-case text-muted-foreground">
										{" "}
										{row.store.name}
									</span>
								) : null}
							</p>
							<span className="tabular-nums text-sm">
								{money(row.amountMinor, country, language)}
							</span>
						</div>
						<ProductLine row={row} language={language} />
						{reason?.(row) ? (
							<p
								data-testid="stale-reason"
								className="text-xs text-muted-foreground"
							>
								{reason(row)}
							</p>
						) : null}
						<PriceFacts row={row} country={country} language={language} t={t} />
					</li>
				))}
			</ul>
		</section>
	);
}
