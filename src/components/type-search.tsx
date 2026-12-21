import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { app } from "#/app.config";
import type { CountryCode } from "#/lib/format";
import { bandText } from "#/lib/format";
import { typeName, useLanguage } from "#/lib/i18n";
import { typeKeys } from "#/lib/query-keys";
import { cn } from "#/lib/utils";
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
	onCountry,
	onQ,
}: {
	country: CountryCode;
	q: string;
	realtime: boolean;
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
								: "bg-paper text-muted-foreground hover:text-foreground",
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
					className="h-12 w-full rounded-lg border-2 border-foreground/80 bg-paper pr-3 pl-11 text-base shadow-[3px_3px_0_var(--foreground)] outline-none placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:shadow-[3px_3px_0_var(--tag)]"
				/>
			</label>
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
					<ul className="flex flex-col divide-y divide-dashed overflow-hidden rounded-lg border bg-paper">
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
									className="flex items-baseline justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted"
								>
									<span data-testid="type-result" className="font-medium">
										{typeName(type, language)}
									</span>
									<span className="figures shrink-0 text-xs text-muted-foreground">
										{bandText(
											{ min: type.band[0], max: type.band[1], unit: type.unit },
											language,
										)}
									</span>
								</Link>
							</li>
						))}
					</ul>
				)}
			</section>
		</div>
	);
}
