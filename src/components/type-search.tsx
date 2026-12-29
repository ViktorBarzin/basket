import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "@viktorbarzin/ui";

import { app } from "#/app.config";
import { ProductPhoto } from "#/components/product-photo";
import type { CountryCode } from "#/lib/format";
import { bandText } from "#/lib/format";
import { typeName, useLanguage } from "#/lib/i18n";
import { categoryKeys, exploreKeys, typeKeys } from "#/lib/query-keys";
import { listCategories } from "#/server/categories.functions";
import { searchCatalog } from "#/server/explore.functions";
import { searchTypes } from "#/server/prices.functions";

export const COUNTRIES: readonly CountryCode[] = ["GB", "BG"];

/**
 * Search Product types by name, in either language, for one Country. The
 * caller keeps the state (the home page in React, /types in the URL).
 */
export function TypeSearch({
	country,
	q,
	realtime,
	catalog = false,
	onCountry,
	onQ,
}: {
	country: CountryCode;
	q: string;
	realtime: boolean;
	/** Search Products too, with names in both languages (explore.search, on /types). */
	catalog?: boolean;
	onCountry: (country: CountryCode) => void;
	onQ: (q: string) => void;
}) {
	const { language, t } = useLanguage();
	const query = q.trim();
	const types = useQuery({
		queryKey: typeKeys.search(country, query),
		queryFn: () => searchTypes({ data: { country, q: query } }),
		refetchInterval: realtime ? false : app.pollMs,
		placeholderData: (previous) => previous,
	});

	return (
		<div className="flex flex-col gap-3">
			<fieldset className="flex gap-1.5">
				<legend className="sr-only">{t("country.label")}</legend>
				{COUNTRIES.map((code) => (
					<button
						key={code}
						type="button"
						aria-pressed={country === code}
						onClick={() => onCountry(code)}
						className={cn(
							"rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
							country === code
								? "border-foreground bg-foreground text-background"
								: "bg-card text-muted-foreground hover:text-foreground",
						)}
					>
						{t(`country.${code}`)}
					</button>
				))}
			</fieldset>
			<label className="relative block">
				<span className="sr-only">{t("search.label")}</span>
				<svg
					aria-hidden="true"
					viewBox="0 0 24 24"
					className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted-foreground"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
				>
					<circle cx="11" cy="11" r="7" />
					<path d="m20 20-3.5-3.5" />
				</svg>
				<input
					type="search"
					aria-label={t("search.label")}
					placeholder={t("search.label")}
					value={q}
					maxLength={100}
					onChange={(event) => onQ(event.target.value)}
					className="h-12 w-full rounded-lg border-2 border-foreground/80 bg-card pr-3 pl-11 text-base shadow-[3px_3px_0_var(--foreground)] outline-none placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:shadow-[3px_3px_0_var(--tag)]"
				/>
			</label>
			{catalog && query !== "" ? (
				<CatalogResults country={country} q={query} />
			) : (
				<section data-testid="type-search" aria-busy={types.isPending}>
					{types.isPending ? (
						<p className="py-3 text-muted-foreground">{t("search.loading")}</p>
					) : types.isError ? (
						<p role="alert">{t("search.error")}</p>
					) : types.data.length === 0 ? (
						<p className="py-3 text-muted-foreground" data-testid="no-types">
							{t("search.none")}
						</p>
					) : (
						<ul className="flex flex-col divide-y divide-dashed overflow-hidden rounded-lg border bg-card">
							{types.data.map((type, i) => (
								<li
									key={type.id}
									className="rise"
									style={{ "--i": Math.min(i, 12) } as React.CSSProperties}
								>
									<Link
										to="/types/$typeId"
										params={{ typeId: type.id }}
										search={{ country }}
										className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-muted"
									>
										<ProductPhoto
											src={type.imageUrl}
											label={typeName(type, language)}
										/>
										<span
											data-testid="type-result"
											className="min-w-0 flex-1 font-medium"
										>
											{typeName(type, language)}
										</span>
										<span className="tabular-nums shrink-0 text-xs text-muted-foreground">
											{bandText(
												{
													min: type.band[0],
													max: type.band[1],
													unit: type.unit,
												},
												language,
											)}
										</span>
									</Link>
								</li>
							))}
						</ul>
					)}
				</section>
			)}
		</div>
	);
}

/**
 * Product types and Products whose name holds the text, in Bulgarian or
 * English, matched without regard to case in either alphabet.
 */
function CatalogResults({ country, q }: { country: CountryCode; q: string }) {
	const { language, t } = useLanguage();
	const results = useQuery({
		queryKey: exploreKeys.search(q, country),
		queryFn: () => searchCatalog({ data: { q, country, limit: 20 } }),
		placeholderData: (previous) => previous,
	});
	// Search answers slugs; the type page is keyed by id.
	const categories = useQuery({
		queryKey: categoryKeys.list(),
		queryFn: () => listCategories(),
	});
	const idOf = new Map(
		(categories.data ?? []).flatMap((c) =>
			c.types.map((type) => [type.slug, type.id] as const),
		),
	);
	const other = language === "bg" ? "en" : "bg";
	return (
		<section
			data-testid="search-results"
			aria-busy={results.isPending}
			className="flex flex-col gap-4"
		>
			{results.isPending ? (
				<p className="py-3 text-muted-foreground">{t("search.loading")}</p>
			) : results.isError ? (
				<p role="alert">{t("search.error")}</p>
			) : results.data.types.length === 0 &&
				results.data.products.length === 0 ? (
				<p className="py-3 text-muted-foreground" data-testid="no-results">
					{t("search.catalogNone")}
				</p>
			) : (
				<>
					{results.data.types.length > 0 ? (
						<div className="flex flex-col gap-1.5">
							<h2 className="font-heading text-sm font-bold tracking-wider uppercase">
								{t("search.types")}
							</h2>
							<ul className="flex flex-col divide-y divide-dashed overflow-hidden rounded-lg border bg-card">
								{results.data.types.map((type) => {
									const id = idOf.get(type.slug);
									const body = (
										<>
											<ProductPhoto
												src={type.imageUrl}
												label={typeName(type, language)}
											/>
											<span className="flex min-w-0 flex-col">
												<span data-testid="type-result" className="font-medium">
													{typeName(type, language)}
												</span>
												<span
													lang={other}
													className="text-sm text-muted-foreground"
												>
													{typeName(type, other)}
												</span>
											</span>
										</>
									);
									return (
										<li key={type.slug}>
											{id ? (
												<Link
													to="/types/$typeId"
													params={{ typeId: id }}
													search={{ country }}
													className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-muted"
												>
													{body}
												</Link>
											) : (
												<span className="flex items-center gap-3 px-3 py-2">
													{body}
												</span>
											)}
										</li>
									);
								})}
							</ul>
						</div>
					) : null}
					{results.data.products.length > 0 ? (
						<div className="flex flex-col gap-1.5">
							<h2 className="font-heading text-sm font-bold tracking-wider uppercase">
								{t("search.products")}
							</h2>
							<ul className="flex flex-col divide-y divide-dashed overflow-hidden rounded-lg border bg-card">
								{results.data.products.map((p) => (
									<li key={p.id}>
										<Link
											to="/products/$productId"
											params={{ productId: p.id }}
											className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-muted"
										>
											<ProductPhoto src={p.imageUrl} label={p.name} />
											<span
												data-testid="product-result"
												className="min-w-0 flex-1"
											>
												{p.name}
												{p.sizeLabel ? (
													<span className="text-muted-foreground">
														{" "}
														· {p.sizeLabel}
													</span>
												) : null}
											</span>
											<span className="shrink-0 text-xs text-muted-foreground uppercase">
												{p.chain.slice(3)}
											</span>
										</Link>
									</li>
								))}
							</ul>
						</div>
					) : null}
				</>
			)}
		</section>
	);
}
