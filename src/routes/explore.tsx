import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	type SearchSchemaInput,
	stripSearchParams,
} from "@tanstack/react-router";
import { track } from "@viktorbarzin/telemetry/browser";
import {
	Button,
	buttonVariants,
	cn,
	Label,
	Switch,
	Tabs,
	TabsList,
	TabsTrigger,
} from "@viktorbarzin/ui";
import { useEffect, useMemo, useState } from "react";

import { app } from "#/app.config";
import { AgentCall } from "#/components/explore/agent-call";
import { Segmented } from "#/components/explore/controls";
import { ExploreEmpty } from "#/components/explore/explore-empty";
import { FilterBar } from "#/components/explore/filter-bar";
import { GroupPicker, GroupsTable } from "#/components/explore/groups-table";
import { IndexGrid, type StaleChain } from "#/components/explore/index-grid";
import { PivotGrid, PivotPicker } from "#/components/explore/pivot-grid";
import { PriceTable } from "#/components/explore/price-table";
import { Page, PageTitle } from "#/components/page";
import { todayIn } from "#/lib/dates";
import type {
	GroupRow,
	PivotCell,
	PriceIndexRow,
	PriceRow,
	ViewAnswer,
} from "#/lib/explore-rows";
import {
	clearFilter,
	exploreHref,
	exportHref,
	fullViewKeys,
	onlyViewKeys,
	sortBy,
	switchShow,
} from "#/lib/explore-url";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { categoryKeys, exploreKeys, indexKeys } from "#/lib/query-keys";
import {
	type CountryCode,
	manyCountries,
	normaliseView,
	parseViewLenient,
	SHOWS,
	type Show,
	type View,
	type ViewInput,
	viewDefaults,
} from "#/lib/view";
import { listCategories } from "#/server/categories.functions";
import {
	checkViewKeysFn,
	getCatalog,
	listExploreStores,
	listStaleChains,
	runViewFn,
} from "#/server/explore.functions";

type CheckedKey = Awaited<ReturnType<typeof checkViewKeysFn>>[number];

const TIME_ZONE: Record<CountryCode, string> = {
	GB: "Europe/London",
	BG: "Europe/Sofia",
};

/**
 * London first: a bare /explore opens the UK Price index. The index needs
 * exactly one Country, so without one it would fall back to the Prices tab.
 */
function withHomeCountry(search: object): Record<string, unknown> {
	const raw: Record<string, unknown> = { ...search };
	if (raw.countries === undefined && (raw.show ?? "index") === "index")
		raw.countries = ["GB"];
	return raw;
}

/** The View without keys set to undefined, so the link never carries them. */
function compact(view: View): View {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(view)) if (v !== undefined) out[k] = v;
	return out as View;
}

/**
 * The index grid wants every Category and Chain at once: follow the pages
 * of the same View, so the rows equal what an agent pages through.
 */
async function answerOf(view: View): Promise<ViewAnswer> {
	const first = await runViewFn({ data: view });
	if (view.show !== "index") return first;
	const rows = [...first.rows];
	let cursor = first.nextCursor;
	for (let page = 0; cursor && page < 20; page++) {
		const next = await runViewFn({ data: { ...view, cursor } });
		rows.push(...next.rows);
		cursor = next.nextCursor;
	}
	return { ...first, rows, nextCursor: null };
}

/**
 * Explore (contracts/ui.md): the search params are the View
 * (explore.view-in-link), parsed leniently so an old or hand-edited link
 * still opens. Tabs: the Price index grid, Prices, Groups and Pivot.
 */
export const Route = createFileRoute("/explore")({
	validateSearch: (
		search: ViewInput & SearchSchemaInput,
	): View & { ignored?: string[] } => {
		// The server sends a link whose keys it dropped to the cleaned link, so
		// the names of the dropped keys travel in `ignored` until the next change.
		const { ignored: before, ...raw } = withHomeCountry(search);
		const parsed = parseViewLenient(raw);
		const ignored = [
			...new Set([
				...(Array.isArray(before)
					? before.filter((k): k is string => typeof k === "string")
					: []),
				...parsed.ignored,
			]),
		];
		return {
			...fullViewKeys(parsed.view),
			ignored: ignored.length > 0 ? ignored : undefined,
		};
	},
	search: { middlewares: [stripSearchParams(viewDefaults)] },
	loader: async ({ location }) => ({
		status: await memberAccess(location.href),
	}),
	// A filter change rewrites the link; the access check need not run again.
	shouldReload: false,
	component: ExplorePage,
});

function ExplorePage() {
	const { status } = Route.useLoaderData();
	const search = Route.useSearch();
	const view = useMemo(() => onlyViewKeys(search), [search]);
	const navigate = Route.useNavigate();
	const { language, t } = useLanguage();
	const ignored = search.ignored ?? [];
	const [origin, setOrigin] = useState("");
	useEffect(() => setOrigin(window.location.origin), []);
	const [copied, setCopied] = useState(false);

	const go = (next: View) => navigate({ search: compact(next), replace: true });
	const patch = (p: Partial<View>) => {
		const next: View = { ...view, ...p };
		delete next.cursor;
		go(next);
	};

	const homeCountry: CountryCode = view.countries?.[0] ?? "GB";
	const country: CountryCode | "both" = manyCountries(view)
		? "both"
		: homeCountry;
	const today = todayIn(TIME_ZONE[homeCountry]);
	const realtimeOff = status.realtime ? false : app.pollMs;

	const normal = normaliseView(view);
	const answer = useQuery({
		queryKey:
			view.show === "index" ? indexKeys.view(normal) : exploreKeys.view(normal),
		queryFn: () => answerOf(view),
		placeholderData: keepPreviousData,
		refetchInterval: realtimeOff,
	});
	const catalog = useQuery({
		queryKey: exploreKeys.catalog(),
		queryFn: () => getCatalog({ data: {} }),
		staleTime: 60_000,
	});
	const categories = useQuery({
		queryKey: categoryKeys.list(),
		queryFn: () => listCategories(),
		refetchInterval: realtimeOff,
	});
	// A link can name a Chain, Category or other key that does not exist.
	// The API refuses it; the page names it, so a typo never reads as "no Prices".
	const keysAsked = {
		chains: view.chains,
		stores: view.stores,
		categories: view.categories,
		types: view.types,
		sources: view.sources,
	};
	const anyKeys = Object.values(keysAsked).some((v) => v && v.length > 0);
	const checked = useQuery({
		queryKey: exploreKeys.view({ checkKeys: keysAsked }),
		queryFn: () => checkViewKeysFn({ data: view }),
		enabled: anyKeys,
		staleTime: 60_000,
	});
	const unknownKeys: CheckedKey[] = anyKeys ? (checked.data ?? []) : [];
	const fixKey = (u: CheckedKey, to: string | null) => {
		const kept = (view[u.key] ?? []).filter((v) => v !== u.value);
		if (to && !kept.includes(to)) kept.push(to);
		const next: Partial<View> = {};
		next[u.key] = kept.length > 0 ? kept : undefined;
		patch(next);
	};
	const indexDay = view.day ?? today;
	const stale = useQuery({
		queryKey: indexKeys.view({ staleChains: homeCountry, day: indexDay }),
		queryFn: () =>
			listStaleChains({ data: { country: homeCountry, day: indexDay } }),
		enabled: view.show === "index",
		staleTime: 300_000,
	});
	// Only the Chains the View asks for: a Chain filter keeps the note to them.
	const staleChains = (stale.data ?? []).filter(
		(c) => !view.chains || view.chains.includes(c.chain),
	);
	const bgInScope = !view.countries || view.countries.includes("BG");
	const stores = useQuery({
		queryKey: exploreKeys.stores("BG"),
		queryFn: () => listExploreStores({ data: { country: "BG" } }),
		enabled: bgInScope,
		staleTime: 300_000,
	});

	useEffect(() => {
		track("explore.viewed", { show: view.show });
	}, [view.show]);

	const categoryName = (slug: string, fallback = slug) => {
		const c = categories.data?.find((x) => x.slug === slug);
		return c ? (language === "bg" ? c.nameBg : c.nameEn) : fallback;
	};
	const data = answer.data?.show === view.show ? answer.data : undefined;
	const cardsHeld = data?.cardsHeld ?? [];

	const copy = async () => {
		await navigator.clipboard.writeText(exploreHref(origin, view));
		setCopied(true);
		setTimeout(() => setCopied(false), 1500);
	};

	return (
		<Page wide>
			<PageTitle
				title={t("explore.title")}
				description={t("explore.lead")}
				actions={
					<>
						<Button
							variant="outline"
							data-testid="copy-link"
							onClick={() => void copy()}
						>
							{copied ? t("explore.copied") : t("explore.copyLink")}
						</Button>
						<a
							data-testid="export-csv"
							href={exportHref(view)}
							download
							onClick={() =>
								track("explore.exported", {
									show: view.show,
									rows: data?.rows.length ?? 0,
								})
							}
							className={buttonVariants()}
						>
							{t("explore.export")}
						</a>
					</>
				}
			/>

			<div className="flex flex-col gap-3">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<Tabs
						value={view.show}
						onValueChange={(show: Show) =>
							go(switchShow(view, show, homeCountry))
						}
					>
						<TabsList aria-label={t("explore.title")}>
							{SHOWS.map((show) => (
								<TabsTrigger
									key={show}
									value={show}
									data-testid={`explore-tab-${show}`}
								>
									{t(`explore.tab.${show}`)}
								</TabsTrigger>
							))}
						</TabsList>
					</Tabs>
					<div className="flex flex-wrap items-center gap-3">
						<Segmented
							testId="country-switch"
							label={t("country.label")}
							value={country}
							options={[
								{ value: "GB", label: t("country.GB") },
								{ value: "BG", label: t("country.BG") },
								{
									value: "both",
									label: t("explore.both"),
									disabled: view.show === "index",
								},
							]}
							onChange={(next) => {
								const countries: CountryCode[] | undefined =
									next === "both" ? undefined : [next];
								// Chains and Stores of the other Country no longer apply.
								const keep = (key: string) =>
									!countries ||
									countries.some((c) => key.startsWith(c.toLowerCase()));
								const chains = view.chains?.filter(keep);
								patch({
									countries,
									chains: chains?.length ? chains : undefined,
									stores: next === "GB" ? undefined : view.stores,
								});
							}}
						/>
						{view.show === "index" ? (
							<Label
								title={
									cardsHeld.length > 0
										? t("explore.myCardsHelp")
										: t("explore.noCards")
								}
							>
								<Switch
									data-testid="cards-switch"
									data-held={cardsHeld.length}
									aria-label={t("explore.myCards")}
									checked={view.cards}
									onCheckedChange={(cards) => patch({ cards })}
								/>
								{t("explore.myCards")}
							</Label>
						) : null}
					</div>
				</div>

				<FilterBar
					view={view}
					catalog={catalog.data}
					stores={bgInScope ? (stores.data ?? []) : []}
					categories={categories.data}
					today={today}
					language={language}
					t={t}
					onChange={patch}
				/>

				{view.show === "groups" ? (
					<GroupPicker
						groupBy={normal.groupBy ?? []}
						t={t}
						onChange={(groupBy) => patch({ groupBy })}
					/>
				) : null}
				{view.show === "pivot" && view.pivot ? (
					<PivotPicker
						pivot={view.pivot}
						t={t}
						onChange={(pivot) => patch({ pivot })}
					/>
				) : null}
				{view.show !== "index" && manyCountries(view) ? (
					<p
						data-testid="country-first"
						className="text-xs text-muted-foreground"
					>
						{t("explore.countryFirst")}
					</p>
				) : null}
				{ignored.length > 0 ? (
					<output
						data-testid="ignored-keys"
						className="block rounded-md border border-dashed border-promo px-3 py-2 text-sm"
					>
						{t("explore.ignored", { keys: ignored.join(", ") })}
					</output>
				) : null}
				{unknownKeys.length > 0 ? (
					<output
						data-testid="unknown-keys"
						className="flex flex-col gap-1.5 rounded-md border border-dashed border-promo px-3 py-2 text-sm"
					>
						{unknownKeys.map((u) => (
							<span
								key={`${u.key}:${u.value}`}
								data-testid="unknown-key"
								data-key={u.key}
								data-value={u.value}
								className="flex flex-wrap items-center gap-x-3 gap-y-1"
							>
								<span>
									{t("explore.unknownKey", {
										value: u.value,
										what: t(`explore.what.${u.key}`),
									})}
									{u.suggestion
										? ` ${t("explore.didYouMean", { suggestion: u.suggestion })}`
										: ""}
								</span>
								{u.suggestion ? (
									<Button
										variant="link"
										size="xs"
										data-testid="use-suggestion"
										onClick={() => fixKey(u, u.suggestion)}
									>
										{t("explore.useSuggestion", { suggestion: u.suggestion })}
									</Button>
								) : null}
								<Button
									variant="link"
									size="xs"
									data-testid="remove-unknown"
									onClick={() => fixKey(u, null)}
									className="text-muted-foreground"
								>
									{t("explore.removeUnknown")}
								</Button>
							</span>
						))}
					</output>
				) : null}
			</div>

			<section
				aria-busy={answer.isFetching}
				aria-live="polite"
				data-testid="explore-answer"
				data-show={data?.show}
				className={cn(
					"flex flex-col gap-3 transition-opacity",
					answer.isPlaceholderData && "opacity-60",
				)}
			>
				{answer.isError ? (
					<p role="alert" className="rounded-md border border-destructive p-3">
						{t("explore.error")} {answer.error.message}
					</p>
				) : !data ? (
					<p className="text-muted-foreground">{t("explore.loading")}</p>
				) : data.rows.length === 0 ? (
					<ExploreEmpty
						emptiedBy={
							unknownKeys.some((u) => u.key === data.emptiedBy)
								? null
								: data.emptiedBy
						}
						noIndex={
							view.show === "index" &&
							data.emptiedBy === null &&
							unknownKeys.length === 0
						}
						t={t}
						onClear={(key) => go(clearFilter(view, key))}
					/>
				) : (
					<Answer
						view={view}
						answer={data}
						today={today}
						language={language}
						t={t}
						categoryName={categoryName}
						onSort={(by) => go(sortBy(view, by))}
						onOpen={(category, chain, shared) => {
							// The Product types the cell's total covers, so the Prices
							// listed are the ones behind it.
							const next: View = {
								...switchShow(view, "prices", homeCountry),
								categories: [category],
								chains: [chain],
							};
							if (shared.length > 0) next.types = [...shared];
							else delete next.types;
							go(next);
						}}
						staleChains={staleChains}
						onPage={(cursor) => {
							const next: View = { ...view };
							if (cursor) next.cursor = cursor;
							else delete next.cursor;
							go(next);
						}}
					/>
				)}
			</section>

			{origin ? <AgentCall origin={origin} view={view} t={t} /> : null}
		</Page>
	);
}

function Answer({
	view,
	answer,
	today,
	language,
	t,
	categoryName,
	onSort,
	onOpen,
	onPage,
	staleChains,
}: {
	view: View;
	answer: ViewAnswer;
	today: string;
	language: ReturnType<typeof useLanguage>["language"];
	t: ReturnType<typeof useLanguage>["t"];
	categoryName: (slug: string, fallback?: string) => string;
	onSort: Parameters<typeof PriceTable>[0]["onSort"];
	onOpen: (category: string, chain: string, shared: readonly string[]) => void;
	onPage: (cursor: string | null) => void;
	staleChains: readonly StaleChain[];
}) {
	// The rows' type follows `show` (contracts/view.md "ViewAnswer").
	switch (answer.show) {
		case "index":
			return (
				<IndexGrid
					rows={answer.rows as PriceIndexRow[]}
					today={today}
					categoryName={categoryName}
					language={language}
					t={t}
					onOpen={onOpen}
					staleChains={staleChains}
				/>
			);
		case "prices":
		case "groups":
		case "pivot":
			return (
				<>
					{answer.show === "prices" ? (
						<PriceTable
							view={answer.view}
							rows={answer.rows as PriceRow[]}
							categoryName={categoryName}
							language={language}
							t={t}
							onSort={onSort}
						/>
					) : answer.show === "groups" ? (
						<GroupsTable
							view={answer.view}
							rows={answer.rows as GroupRow[]}
							language={language}
							t={t}
							onSort={onSort}
						/>
					) : (
						<PivotGrid
							view={answer.view}
							cells={answer.rows as PivotCell[]}
							language={language}
							t={t}
						/>
					)}
					<Pager
						count={answer.rows.length}
						first={!view.cursor}
						next={answer.nextCursor}
						t={t}
						onPage={onPage}
					/>
				</>
			);
	}
}

function Pager({
	count,
	first,
	next,
	t,
	onPage,
}: {
	count: number;
	first: boolean;
	next: string | null;
	t: ReturnType<typeof useLanguage>["t"];
	onPage: (cursor: string | null) => void;
}) {
	return (
		<div className="flex items-center justify-between gap-3 text-sm">
			<span
				data-testid="row-count"
				className="tabular-nums text-muted-foreground"
			>
				{t("explore.rows", { n: String(count) })}
			</span>
			<span className="flex gap-2">
				{first ? null : (
					<Button variant="ghost" size="sm" onClick={() => onPage(null)}>
						{t("explore.firstPage")}
					</Button>
				)}
				{next ? (
					<Button
						variant="outline"
						size="sm"
						data-testid="next-page"
						onClick={() => onPage(next)}
					>
						{t("explore.nextPage")}
					</Button>
				) : null}
			</span>
		</div>
	);
}
