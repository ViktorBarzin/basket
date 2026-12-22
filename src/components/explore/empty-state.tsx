/**
 * A View with no rows says which filter removed the last ones, and offers
 * to clear it (spec edge case "a filter matches no rows").
 */
import type { Translate } from "#/lib/i18n";
import type { FilterKey } from "#/lib/view";
import { filterLabel } from "./controls";

export function EmptyState({
	emptiedBy,
	t,
	onClear,
}: {
	emptiedBy: FilterKey | null;
	t: Translate;
	onClear: (key: FilterKey) => void;
}) {
	const name = emptiedBy ? filterLabel(emptiedBy, t) : null;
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
