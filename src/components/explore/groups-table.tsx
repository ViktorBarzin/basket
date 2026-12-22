/**
 * The Groups tab (explore.group-and-sort): up to 3 group fields, and per
 * group the count and the min, median and max unit price. The unit is
 * always the last key, so kg and L never share a row. Labels follow the
 * Shopper's language. Without Product type in the groups, a group's unit
 * prices mix different items, and a note says so.
 */

import { fieldValueLabel } from "#/lib/explore-labels";
import type { GroupRow } from "#/lib/explore-rows";
import { activeSort, likeForLike } from "#/lib/explore-url";
import { perUnit } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";
import { cn } from "#/lib/utils";
import { FIELDS, type Field, type SortKey, type View } from "#/lib/view";
import { fieldLabel, SortHeader } from "./controls";

const MAX_GROUP_FIELDS = 3;

/** Pick group fields in order; Country stays first when two are in scope. */
export function GroupPicker({
	groupBy,
	t,
	onChange,
}: {
	groupBy: readonly Field[];
	t: Translate;
	onChange: (groupBy: Field[]) => void;
}) {
	const own = groupBy.filter((f) => f !== "country");
	const full = own.length >= MAX_GROUP_FIELDS;
	return (
		<fieldset
			data-testid="group-picker"
			className="flex flex-wrap items-center gap-1.5"
		>
			<legend className="mr-1 float-left font-display text-xs font-bold tracking-wider uppercase">
				{t("explore.groupBy")}
			</legend>
			{FIELDS.map((f) => {
				const at = groupBy.indexOf(f);
				const on = at >= 0;
				return (
					<button
						key={f}
						type="button"
						aria-pressed={on}
						data-field={f}
						disabled={!on && full}
						onClick={() => {
							const next = on
								? groupBy.filter((g) => g !== f)
								: [...groupBy, f];
							if (next.length > 0) onChange(next);
						}}
						className={cn(
							"inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm transition-colors disabled:opacity-40",
							on
								? "border-foreground bg-foreground text-background"
								: "border-foreground/25 bg-paper hover:border-foreground/60",
						)}
					>
						{on ? (
							<span className="figures text-[11px] opacity-70">{at + 1}</span>
						) : null}
						{fieldLabel(f, t)}
					</button>
				);
			})}
			<span className="text-xs text-muted-foreground">
				{t("explore.groupMax")}
			</span>
		</fieldset>
	);
}

const STATS = [
	{ key: "count", sort: "count", label: "explore.col.count" },
	{ key: "minUnit", sort: "min", label: "explore.col.min" },
	{ key: "medianUnit", sort: "median", label: "explore.col.median" },
	{ key: "maxUnit", sort: "max", label: "explore.col.max" },
] as const;

export function GroupsTable({
	view,
	rows,
	language,
	t,
	onSort,
}: {
	view: View;
	rows: readonly GroupRow[];
	language: Language;
	t: Translate;
	onSort: (by: SortKey) => void;
}) {
	const fields = view.groupBy ?? [];
	const sort = activeSort(view);
	return (
		<>
			{likeForLike(fields, view) ? null : (
				<p
					data-testid="mixed-types-note"
					className="text-xs text-muted-foreground"
				>
					{t("explore.groupsMixedTypes")}
				</p>
			)}
			<div className="overflow-x-auto rounded-lg border-2 border-foreground/80 bg-paper">
				<table
					data-testid="explore-table"
					className="w-full border-collapse text-sm"
				>
					<thead>
						<tr>
							{fields.map((f) => (
								<SortHeader
									key={f}
									label={fieldLabel(f, t)}
									active={sort?.by === f ? sort.dir : null}
									onSort={() => onSort(f)}
								/>
							))}
							{STATS.map((s) => (
								<SortHeader
									key={s.key}
									label={t(s.label)}
									align="right"
									active={sort?.by === s.sort ? sort.dir : null}
									onSort={() => onSort(s.sort)}
								/>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((r) => (
							<tr
								key={JSON.stringify(r.key)}
								data-testid="group-row"
								className="border-b border-dashed last:border-b-0 hover:bg-muted/50"
							>
								{fields.map((f, i) => (
									<td
										key={f}
										data-field={f}
										className={cn(
											"px-2.5 py-2",
											i === 0 && "font-display font-bold uppercase",
										)}
									>
										{fieldValueLabel(
											f,
											r.key[f] ?? null,
											{
												label: r.label[f] ?? r.key[f] ?? "-",
												labelBg: r.labelBg[f] ?? r.label[f] ?? r.key[f] ?? "-",
											},
											language,
											t,
										)}
									</td>
								))}
								<td className="figures px-2.5 py-2 text-right">{r.count}</td>
								{(["minUnit", "medianUnit", "maxUnit"] as const).map((k) => (
									<td
										key={k}
										data-testid={`group-${k}`}
										className={cn(
											"figures px-2.5 py-2 text-right whitespace-nowrap",
											k === "minUnit" && "font-bold",
										)}
									>
										{perUnit(r[k], r.unit, r.currency, language)}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
