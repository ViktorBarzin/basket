import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { cn } from "@viktorbarzin/ui";

import { app } from "#/app.config";
import { Page } from "#/components/page";
import { COUNTRIES } from "#/components/type-search";
import { asCountry, type CountryCode, shortDateTime } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { sourceKeys } from "#/lib/query-keys";
import { listSources } from "#/server/prices.functions";

interface SourcesSearch {
	country?: CountryCode;
}

function sourcesQuery(country: CountryCode | undefined) {
	return queryOptions({
		queryKey: sourceKeys.list(country),
		queryFn: () => listSources({ data: country ? { country } : {} }),
	});
}

type SourceStatusName =
	| "ok"
	| "stale"
	| "blocked"
	| "failing"
	| "stopped"
	| "no_route";

const STATUS_STYLE: Record<SourceStatusName, string> = {
	ok: "bg-ok text-ok-foreground",
	stale: "bg-tag text-tag-foreground",
	blocked: "bg-promo text-promo-foreground",
	failing: "bg-promo/15 text-promo",
	stopped: "bg-muted text-muted-foreground",
	no_route:
		"border border-dashed border-muted-foreground text-muted-foreground",
};

/**
 * Where Prices come from (fresh.source-status-visible): each Source with
 * its Chain, Country, status, last good run, last run's outcome and stop
 * reason.
 */
export const Route = createFileRoute("/sources")({
	validateSearch: (search: Record<string, unknown>): SourcesSearch =>
		search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {},
	loaderDeps: ({ search }) => ({ country: search.country }),
	loader: async ({ context, deps, location }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(sourcesQuery(deps.country));
		return { status };
	},
	component: SourcesPage,
});

function SourcesPage() {
	const { status } = Route.useLoaderData();
	const { country } = Route.useSearch();
	const { language, t } = useLanguage();
	const sources = useQuery({
		...sourcesQuery(country),
		refetchInterval: status.realtime ? false : app.pollMs,
		placeholderData: (previous) => previous,
	});

	return (
		<Page>
			<header className="flex flex-col gap-2">
				<h1 className="font-heading text-3xl font-bold tracking-tight uppercase">
					{t("sources.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("sources.lead")}</p>
				<nav aria-label={t("country.label")} className="flex gap-1.5">
					{[undefined, ...COUNTRIES].map((code) => (
						<Link
							key={code ?? "all"}
							to="/sources"
							search={code ? { country: code } : {}}
							aria-current={code === country ? "page" : undefined}
							className={cn(
								"rounded-full border px-3 py-1 text-sm font-medium",
								code === country
									? "border-foreground bg-foreground text-background"
									: "bg-card text-muted-foreground hover:text-foreground",
							)}
						>
							{code ? t(`country.${code}`) : t("sources.all")}
						</Link>
					))}
				</nav>
			</header>
			{sources.isError ? (
				<p role="alert">{t("error.load")}</p>
			) : !sources.data ? (
				<p className="text-muted-foreground">{t("search.loading")}</p>
			) : (
				<ul data-testid="source-rows" className="flex flex-col gap-2">
					{sources.data.map((s) => {
						const code = asCountry(s.country);
						return (
							<li
								key={s.slug}
								data-testid="source-row"
								data-slug={s.slug}
								data-status={s.status}
								className="flex flex-col gap-2 rounded-lg border bg-card p-3.5"
							>
								<div className="flex items-start justify-between gap-3">
									<div className="min-w-0">
										<p
											data-testid="source-chain"
											className="font-heading text-lg leading-tight font-bold uppercase"
										>
											{s.chain ??
												t(
													s.kind === "receipt"
														? "sources.receipts"
														: "sources.governmentFile",
												)}
										</p>
										<p className="tabular-nums text-xs text-muted-foreground">
											{s.slug} · {t(`country.${code}`)}
										</p>
									</div>
									<span
										data-testid="source-status"
										className={cn(
											"shrink-0 rounded-sm px-2 py-0.5 text-xs font-bold tracking-wide uppercase",
											STATUS_STYLE[s.status],
										)}
									>
										{t(`status.${s.status}`)}
									</span>
								</div>
								<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
									<dt className="text-muted-foreground">
										{t("sources.lastGood")}
									</dt>
									<dd data-testid="source-last-good" className="tabular-nums">
										{s.lastGoodRunAt
											? shortDateTime(s.lastGoodRunAt, code, language)
											: t("sources.never")}
									</dd>
									{s.lastOutcome ? (
										<>
											<dt className="text-muted-foreground">
												{t("sources.lastOutcome")}
											</dt>
											<dd data-testid="source-outcome" className="tabular-nums">
												{s.lastOutcome}
												{s.lastRunAt
													? `, ${shortDateTime(s.lastRunAt, code, language)}`
													: ""}
												{s.stopReason ? (
													<span
														data-testid="source-stop-reason"
														className="text-promo"
													>
														{" "}
														· {s.stopReason}
													</span>
												) : null}
											</dd>
										</>
									) : null}
								</dl>
							</li>
						);
					})}
				</ul>
			)}
		</Page>
	);
}
