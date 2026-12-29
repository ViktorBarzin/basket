import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "@viktorbarzin/ui";
import { type CSSProperties, useEffect, useRef } from "react";

import { app } from "#/app.config";
import { Page } from "#/components/page";
import { KindChip, kindLabel, PriceLabel } from "#/components/price-bits";
import { ProductPhoto } from "#/components/product-photo";
import { type CountryCode, money, shortDate } from "#/lib/format";
import { type Translate, typeName, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { dueKeys, splitKeys } from "#/lib/query-keys";
import { getDueList } from "#/server/due.functions";
import { getSplit, openSplit } from "#/server/split.functions";

interface SplitSearch {
	country?: CountryCode;
}

function dueQuery(country: CountryCode | undefined) {
	return queryOptions({
		queryKey: dueKeys.list(country),
		queryFn: () => getDueList({ data: country ? { country } : {} }),
	});
}

function splitQuery(tripId: string) {
	return queryOptions({
		queryKey: splitKeys.trip(tripId),
		queryFn: () => getSplit({ data: { tripId } }),
	});
}

type SplitView = Awaited<ReturnType<typeof getSplit>>;
type SplitResult = SplitView["split"];

const COUNTRIES: readonly CountryCode[] = ["GB", "BG"];

/**
 * The Split of the open Trip (specs/003-split contracts/ui.md `/split`):
 * each Store's items and total, the Split total, the cheapest single Store,
 * the Saving, the Store the Minimum saving kept out and the items no Store
 * prices (split.shows-saving, split.shows-sources, split.unpriced-listed,
 * split.reports-skipped-saving). A Due list write refreshes it, since
 * `splitKeys` sit under `dueKeys`.
 */
export const Route = createFileRoute("/split")({
	validateSearch: (search: Record<string, unknown>): SplitSearch =>
		search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {},
	loaderDeps: ({ search }) => ({ country: search.country }),
	loader: async ({ context, location, deps }) => {
		const status = await memberAccess(location.href);
		const list = await context.queryClient.ensureQueryData(
			dueQuery(deps.country),
		);
		if (list.trip)
			await context.queryClient.ensureQueryData(splitQuery(list.trip.id));
		return { status };
	},
	component: SplitPage,
});

function SplitPage() {
	const { status } = Route.useLoaderData();
	const search = Route.useSearch();
	const { language, t } = useLanguage();
	const poll = status.realtime ? false : app.pollMs;
	const due = useQuery({
		...dueQuery(search.country),
		refetchInterval: poll,
		placeholderData: (previous) => previous,
	});
	const tripId = due.data?.trip?.id;
	const view = useQuery({
		...splitQuery(tripId ?? ""),
		enabled: Boolean(tripId),
		refetchInterval: poll,
		placeholderData: (previous) => previous,
	});
	const country = due.data?.country ?? search.country ?? "GB";
	const data = view.data;
	// One opening per Trip per visit (outcome.split-used); refetches only read.
	const opened = useRef(new Set<string>());
	useEffect(() => {
		if (!tripId || opened.current.has(tripId)) return;
		opened.current.add(tripId);
		openSplit({ data: { tripId } }).catch(() => {
			// The page still shows the Split; a lost opening only skips a count.
		});
	}, [tripId]);

	return (
		<Page>
			<header className="flex flex-col gap-2">
				<h1 className="font-heading text-3xl font-bold tracking-tight uppercase">
					{t("split.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("split.lead")}</p>
			</header>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<fieldset data-testid="country-switch" className="flex gap-1.5">
					<legend className="sr-only">{t("country.label")}</legend>
					{COUNTRIES.map((code) => (
						<Link
							key={code}
							to="/split"
							search={{ country: code }}
							aria-pressed={country === code}
							data-country={code}
							className={cn(
								"rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
								country === code
									? "border-foreground bg-foreground text-background"
									: "bg-card text-muted-foreground hover:text-foreground",
							)}
						>
							{t(`country.${code}`)}
						</Link>
					))}
				</fieldset>
				{data ? (
					<p className="tabular-nums text-xs text-muted-foreground">
						{t("split.trip", {
							date: shortDate(data.split.tripDate, language),
						})}
					</p>
				) : null}
			</div>

			{view.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{t("receipt.error", { message: view.error.message })}
				</p>
			) : null}

			{data ? <SplitBody view={data} /> : null}
		</Page>
	);
}

function SplitBody({ view }: { view: SplitView }) {
	const { language, t } = useLanguage();
	const s = view.split;
	const country = view.country;
	const amount = (minor: number) => money(minor, country, language);
	const storeName = (id: string | undefined) =>
		view.myStores.find((m) => m.id === id)?.name ?? "";
	const typeOf = (id: string) => view.types.find((ty) => ty.id === id);

	const limits = (
		<p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
			<span data-testid="split-limits">
				{t("split.limits", {
					n: String(s.maxStores),
					amount: amount(s.minSavingMinor),
				})}
			</span>
			<Link
				to="/stores"
				search={{ country }}
				className="font-semibold text-foreground underline underline-offset-4"
			>
				{t("split.change")}
			</Link>
		</p>
	);

	if (view.myStores.length === 0)
		return (
			<div
				data-testid="split-no-stores"
				className="flex flex-col items-center gap-3 rounded-lg border-2 border-dashed px-4 py-10 text-center"
			>
				<p className="font-medium">{t("split.noStores")}</p>
				<Link
					to="/stores"
					search={{ country }}
					className="rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background"
				>
					{t("split.noStoresLink")}
				</Link>
			</div>
		);

	if (view.types.length === 0)
		return (
			<>
				<p
					data-testid="split-nothing"
					className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground"
				>
					{t("split.nothing")}
				</p>
				{limits}
			</>
		);

	const itemsInSplit = s.stores.reduce((n, st) => n + st.items.length, 0);
	return (
		<>
			<Summary view={view} itemsInSplit={itemsInSplit} />
			{limits}

			{s.skipped ? (
				<p
					data-testid="skipped-store"
					data-store={s.skipped.storeId}
					className="rounded-lg border-2 border-dashed border-foreground/40 bg-card px-3.5 py-3 text-sm"
				>
					{skippedText(s.skipped, {
						store: storeName(s.skipped.storeId),
						names: (id) => {
							const ty = typeOf(id);
							return ty ? typeName(ty, language) : id;
						},
						amount,
						min: amount(s.minSavingMinor),
						t,
					})}
				</p>
			) : null}

			<div className="flex flex-col gap-8 pt-2">
				{s.stores.map((st, i) => (
					<StoreSlip
						key={st.storeId}
						index={i}
						store={st}
						country={country}
						name={(id) => {
							const ty = typeOf(id);
							return ty ? typeName(ty, language) : "";
						}}
						photo={(productId) => view.productPhotos[productId] ?? null}
					/>
				))}
			</div>

			{s.unpriced.length > 0 ? (
				<section className="flex flex-col gap-2">
					<div className="flex items-baseline justify-between border-b-2 border-foreground pb-1">
						<h2 className="font-heading text-lg font-bold tracking-tight uppercase">
							{t("split.unpriced")}
						</h2>
						<span className="text-xs text-muted-foreground">
							{t("split.unpricedLead")}
						</span>
					</div>
					<ul className="flex flex-col divide-y divide-dashed rounded-lg border border-dashed">
						{s.unpriced.map((u) => {
							const ty = typeOf(u.productTypeId);
							return (
								<li
									key={u.productTypeId}
									data-testid="unpriced-item"
									data-type={ty?.slug}
									data-reason={u.reason}
									className="flex items-center gap-3 px-3.5 py-2.5"
								>
									<ProductPhoto
										src={ty?.imageUrl}
										label={ty ? typeName(ty, language) : ""}
									/>
									<span className="flex min-w-0 flex-col gap-0.5">
										<span className="font-medium">
											{ty ? typeName(ty, language) : u.productTypeId}
										</span>
										<span className="text-xs text-muted-foreground">
											{reasonText(u.reason, storeName(u.storeId), t)}
										</span>
									</span>
								</li>
							);
						})}
					</ul>
				</section>
			) : null}
		</>
	);
}

/**
 * The Store the Minimum saving kept out: what it would save, and the items
 * only it prices with their cost there (split.reports-skipped-saving,
 * split.reports-skipped-items). A Store that only adds items saves nothing.
 */
function skippedText(
	skipped: NonNullable<SplitResult["skipped"]>,
	at: {
		store: string;
		names: (productTypeId: string) => string;
		amount: (minor: number) => string;
		min: string;
		t: Translate;
	},
): string {
	const vars = {
		store: at.store,
		amount: at.amount(skipped.savingMinor),
		min: at.min,
	};
	if (skipped.onlyPrices.length === 0) return at.t("split.skipped", vars);
	const items = {
		...vars,
		names: skipped.onlyPrices.map(at.names).join(", "),
		cost: at.amount(skipped.onlyPricesMinor),
	};
	return at.t(
		skipped.savingMinor > 0 ? "split.skippedItems" : "split.skippedItemsOnly",
		items,
	);
}

function reasonText(
	reason: SplitResult["unpriced"][number]["reason"],
	store: string,
	t: Translate,
): string {
	return t(`split.reason.${reason}`, { store });
}

/** The Split total, the cheapest single Store and the Saving, as a shelf tag. */
function Summary({
	view,
	itemsInSplit,
}: {
	view: SplitView;
	itemsInSplit: number;
}) {
	const { language, t } = useLanguage();
	const s = view.split;
	const amount = (minor: number) => money(minor, view.country, language);
	const single = s.cheapestSingle;
	const singleName =
		view.myStores.find((m) => m.id === single?.storeId)?.name ?? "";
	return (
		<section className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-stretch">
			<div className="flex flex-col justify-between gap-3 rounded-lg border-2 border-foreground bg-card p-4">
				<div className="flex items-baseline justify-between gap-3">
					<span className="font-heading text-sm font-bold tracking-wide uppercase">
						{t("split.total")}
					</span>
					<span
						data-testid="split-total"
						className="tabular-nums text-3xl font-black tracking-tight"
					>
						{amount(s.totalMinor)}
					</span>
				</div>
				<p className="tabular-nums text-xs text-muted-foreground">
					{t("split.items", { n: String(itemsInSplit) })} ·{" "}
					{s.stores.map((st) => st.name).join(" + ")}
				</p>
				{single ? (
					<div
						data-testid="cheapest-single"
						data-store={single.storeId}
						className="flex items-baseline justify-between gap-3 border-t border-dashed pt-2 text-sm"
					>
						<span className="flex flex-col">
							<span className="text-xs text-muted-foreground">
								{t("split.cheapestSingle")}
							</span>
							<span className="font-medium">{singleName}</span>
						</span>
						<span className="flex flex-col items-end">
							<span className="tabular-nums font-semibold">
								{amount(single.totalMinor)}
							</span>
							{single.itemsCompared < itemsInSplit ? (
								<span
									data-testid="items-compared"
									className="tabular-nums text-xs text-muted-foreground"
								>
									{t("split.onItems", {
										k: String(single.itemsCompared),
										n: String(itemsInSplit),
									})}
								</span>
							) : null}
						</span>
					</div>
				) : null}
			</div>
			{s.savingMinor !== null ? (
				<div
					data-testid="saving"
					className="relative flex min-w-44 -rotate-2 flex-col justify-center gap-1 rounded-md bg-tag px-5 py-4 text-tag-foreground shadow-[3px_4px_0_var(--foreground)]"
				>
					<span
						aria-hidden="true"
						className="absolute top-3 right-3 size-2.5 rounded-full border-2 border-tag-foreground/60 bg-background"
					/>
					<span className="font-heading text-sm font-bold tracking-wide uppercase">
						{t("split.saving")}
					</span>
					<span
						data-testid="saving-amount"
						className="tabular-nums text-4xl leading-none font-black"
					>
						{amount(s.savingMinor)}
					</span>
					<span className="text-xs font-medium">
						{t("split.savingLead", { store: singleName })}
					</span>
				</div>
			) : (
				<p
					data-testid="no-saving"
					className="rounded-lg border border-dashed px-3.5 py-3 text-sm text-muted-foreground sm:max-w-56"
				>
					{t("split.oneStore")}
				</p>
			)}
		</section>
	);
}

/** One Store's share of the Split, as a slip of till paper. */
function StoreSlip({
	index,
	store,
	country,
	name,
	photo,
}: {
	index: number;
	store: SplitResult["stores"][number];
	country: CountryCode;
	name: (productTypeId: string) => string;
	/** product.photo: the photo of the Product this Store's line buys. */
	photo: (productId: string) => string | null;
}) {
	const { language, t } = useLanguage();
	return (
		<article
			data-testid="split-store"
			data-store={store.storeId}
			className="slip rise relative bg-card px-4 pt-4 pb-3 shadow-[0_1px_0_var(--border)]"
			style={{ "--i": index } as CSSProperties}
		>
			<header className="flex items-center gap-3 border-b border-dashed pb-2">
				<span
					aria-hidden="true"
					className="tabular-nums grid size-8 shrink-0 -rotate-6 place-items-center rounded-sm bg-foreground text-sm font-black text-background"
				>
					{index + 1}
				</span>
				<h2
					data-testid="split-store-name"
					className="min-w-0 flex-1 font-heading text-xl leading-tight font-bold tracking-tight break-words uppercase"
				>
					{store.name}
				</h2>
				<span className="tabular-nums text-xs text-muted-foreground">
					{t("split.items", { n: String(store.items.length) })}
				</span>
			</header>
			<ul className="flex flex-col">
				{store.items.map((item) => (
					<li
						key={item.productTypeId}
						data-testid="split-item"
						data-kind={item.kind}
						className="flex items-start gap-3 border-b border-dotted py-2 last:border-b-0"
					>
						<ProductPhoto
							src={photo(item.productId)}
							label={name(item.productTypeId) || item.productName}
							size="sm"
						/>
						<div className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="text-sm font-medium">{item.productName}</span>
							<span className="text-xs text-muted-foreground">
								{name(item.productTypeId)} · {item.sizeLabel}
								{item.quantity > 1 ? (
									<span className="tabular-nums font-bold text-foreground">
										{" "}
										&times;{item.quantity}
									</span>
								) : null}
							</span>
							<span className="flex flex-wrap items-center gap-1.5 pt-0.5">
								<KindChip kind={item.kind}>
									{kindLabel(item.kind, null, t)}
								</KindChip>
								{item.online ? (
									<PriceLabel testId="label-online" tone="online">
										{t("label.online")}
									</PriceLabel>
								) : null}
								{item.mayIncludeCard ? (
									<PriceLabel testId="label-may-need-card" tone="card">
										{t("label.mayNeedCard")}
									</PriceLabel>
								) : null}
							</span>
						</div>
						<span
							data-testid="split-item-cost"
							className="tabular-nums shrink-0 pt-0.5 text-sm font-semibold"
						>
							{money(item.costMinor, country, language)}
						</span>
					</li>
				))}
			</ul>
			<footer className="flex items-baseline justify-between border-t-2 border-foreground pt-2">
				<span className="font-heading text-sm font-bold tracking-widest uppercase">
					{t("split.storeTotal")}
				</span>
				<span
					data-testid="split-store-total"
					className="tabular-nums text-lg font-black"
				>
					{money(store.totalMinor, country, language)}
				</span>
			</footer>
		</article>
	);
}
