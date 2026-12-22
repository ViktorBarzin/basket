/**
 * A View with no rows says which filter removed the last ones, and offers
 * to clear it (spec edge case "a filter matches no rows"). An Index with
 * no rows and no filter to blame says the Country has no index yet.
 */
import type { Translate } from "#/lib/i18n";
import type { FilterKey } from "#/lib/view";
import { filterLabel } from "./controls";

export function EmptyState({
	emptiedBy,
	noIndex = false,
	t,
	onClear,
}: {
	emptiedBy: FilterKey | null;
	/** The Index answered nothing and no filter removed it. */
	noIndex?: boolean;
	t: Translate;
	onClear: (key: FilterKey) => void;
}) {
	const name = emptiedBy ? filterLabel(emptiedBy, t) : null;
	if (noIndex)
		return (
			<section
				data-testid="explore-empty"
				data-reason="no-index"
				className="flex flex-col items-start gap-2 rounded-lg border-2 border-dashed border-foreground/40 bg-paper p-5"
			>
				<p className="font-display text-xl font-bold uppercase">
					{t("explore.indexEmpty")}
				</p>
				<p className="max-w-prose text-sm">{t("explore.indexEmptyWhy")}</p>
			</section>
		);
	return (
		<section
			data-testid="explore-empty"
			className="flex flex-col items-start gap-3 rounded-lg border-2 border-dashed border-foreground/40 bg-paper p-5"
		>
			<p className="font-display text-xl font-bold uppercase">
				{t("explore.empty")}
			</p>
			{emptiedBy && name ? (
				<>
					<p className="text-sm">
						<span data-testid="emptied-by" data-filter={emptiedBy}>
							{t("explore.emptiedBy", { filter: name })}
						</span>
					</p>
					<button
						type="button"
						data-testid="clear-emptied-by"
						onClick={() => onClear(emptiedBy)}
						className="rounded-md bg-foreground px-3 py-1.5 text-sm font-semibold text-background"
					>
						{t("explore.clearFilter", { filter: name })}
					</button>
				</>
			) : null}
		</section>
	);
}
