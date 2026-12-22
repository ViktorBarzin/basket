import { createFileRoute } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell";
import { TypeSearch } from "#/components/type-search";
import type { CountryCode } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";

interface TypesSearch {
	country?: CountryCode;
	q?: string;
}

/** /types: search Product types by name, filtered by Country (contracts/ui.md). */
export const Route = createFileRoute("/types/")({
	validateSearch: (search: Record<string, unknown>): TypesSearch => ({
		...(search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {}),
		...(typeof search.q === "string" && search.q !== ""
			? { q: search.q.slice(0, 100) }
			: {}),
	}),
	loader: () => memberAccess("/types"),
	// Typing changes the URL; the access check need not run per key.
	shouldReload: false,
	component: TypesPage,
});

function TypesPage() {
	const status = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = Route.useNavigate();
	const { t } = useLanguage();
	const country = search.country ?? "GB";
	return (
		<AppShell status={status}>
			<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
				{t("types.title")}
			</h1>
			<TypeSearch
				country={country}
				q={search.q ?? ""}
				realtime={status.realtime}
				catalog
				onCountry={(next) =>
					navigate({
						search: (prev) => ({ ...prev, country: next }),
						replace: true,
					})
				}
				onQ={(next) =>
					navigate({
						search: (prev) => ({ ...prev, q: next === "" ? undefined : next }),
						replace: true,
					})
				}
			/>
		</AppShell>
	);
}
