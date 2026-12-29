/**
 * The Groups tab (explore.group-and-sort): up to 3 group fields, and per
 * group the count and the min, median and max unit price. The unit is
 * always the last key, so kg and L never share a row. Labels follow the
 * Shopper's language. Without Product type in the groups, a group's unit
 * prices mix different items, and a note says so. On a phone each group is
 * a card with all four figures and a row of sort buttons, so the sort
 * column is never off screen.
 */

import { cn } from "@viktorbarzin/ui";

import { ProductPhoto } from "#/components/product-photo";
import { fieldValueLabel } from "#/lib/explore-labels";
import type { GroupRow } from "#/lib/explore-rows";
import { activeSort, likeForLike } from "#/lib/explore-url";
import { perUnit } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";
import { FIELDS, type SortKey, type View, type ViewField } from "#/lib/view";
import { fieldLabel, SortHeader } from "./controls";

const MAX_GROUP_FIELDS = 3;

/**
 * explore.photos: the group field whose rows carry a photo, Product before
 * Product type, as `runView` picks it; null when neither is grouped.
 */
export function photoField(
	fields: readonly ViewField[],
): "product" | "type" | null {
	if (fields.includes("product")) return "product";
	if (fields.includes("type")) return "type";
	return null;
}

/** Pick group fields in order; Country stays first when two are in scope. */
export function GroupPicker({
	groupBy,
	t,
	onChange,
}: {
	groupBy: readonly ViewField[];
	t: Translate;
	onChange: (groupBy: ViewField[]) => void;
}) {
	const own = groupBy.filter((f) => f !== "country");
	const full = own.length >= MAX_GROUP_FIELDS;
	return (
		<fieldset
			data-testid="group-picker"
			className="flex flex-wrap items-center gap-1.5"
		>
			<legend className="mr-1 float-left font-heading text-xs font-bold tracking-wider uppercase">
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
								: "border-foreground/25 bg-card hover:border-foreground/60",
						)}
					>
						{on ? (
							<span className="tabular-nums text-[11px] opacity-70">
								{at + 1}
							</span>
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
	const pictured = photoField(fields);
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
			<GroupCards
				fields={fields}
				rows={rows}
				sort={sort}
				language={language}
				t={t}
				onSort={onSort}
			/>
			<div className="hidden overflow-x-auto rounded-lg border-2 border-foreground/80 bg-card sm:block">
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
											i === 0 && "font-heading font-bold uppercase",
										)}
									>
										{f === pictured ? (
											<span className="flex items-center gap-2.5">
												<ProductPhoto
													src={r.imageUrl}
													label={keyLabel(r, f, language, t)}
													size="sm"
												/>
												<span className="min-w-0">
													{keyLabel(r, f, language, t)}
												</span>
											</span>
										) : (
											keyLabel(r, f, language, t)
										)}
									</td>
								))}
								<td className="tabular-nums px-2.5 py-2 text-right">
									{r.count}
								</td>
								{(["minUnit", "medianUnit", "maxUnit"] as const).map((k) => (
									<td
										key={k}
										data-testid={`group-${k}`}
										className={cn(
											"tabular-nums px-2.5 py-2 text-right whitespace-nowrap",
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

function keyLabel(
	r: GroupRow,
	f: ViewField,
	language: Language,
	t: Translate,
): string {
	return fieldValueLabel(
		f,
		r.key[f] ?? null,
		{
			label: r.label[f] ?? r.key[f] ?? "-",
			labelBg: r.labelBg[f] ?? r.label[f] ?? r.key[f] ?? "-",
		},
		language,
		t,
	);
}

/** The phone layout: one card per group, the sort figure first. */
function GroupCards({
	fields,
	rows,
	sort,
	language,
	t,
	onSort,
}: {
	fields: readonly ViewField[];
	rows: readonly GroupRow[];
	sort: ReturnType<typeof activeSort>;
	language: Language;
	t: Translate;
	onSort: (by: SortKey) => void;
}) {
	const pictured = photoField(fields);
	const lead =
		sort?.by === "median"
			? "medianUnit"
			: sort?.by === "max"
				? "maxUnit"
				: "minUnit";
	return (
		<div className="flex flex-col gap-2 sm:hidden">
			<fieldset
				data-testid="group-card-sort"
				className="flex flex-wrap items-center gap-1.5"
			>
				<legend className="mr-1 float-left font-heading text-xs font-bold tracking-wider uppercase">
					{t("explore.sortBy")}
				</legend>
				{STATS.map((s) => {
					const dir = sort?.by === s.sort ? sort.dir : null;
					return (
						<button
							key={s.key}
							type="button"
							aria-pressed={dir !== null}
							onClick={() => onSort(s.sort)}
							className={cn(
								"inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm",
								dir
									? "border-foreground bg-foreground text-background"
									: "border-foreground/25 bg-card",
							)}
						>
							{t(s.label)}
							<span aria-hidden="true" className="text-[10px]">
								{dir === "asc" ? "▲" : dir === "desc" ? "▼" : ""}
							</span>
						</button>
					);
				})}
			</fieldset>
			<ul data-testid="group-cards" className="flex flex-col gap-2">
				{rows.map((r) => (
					<li
						key={JSON.stringify(r.key)}
						data-testid="group-card"
						className="flex flex-col gap-1 rounded-lg border-2 border-foreground/80 bg-card p-3"
					>
						{/* The photo sits in the title row, so the figures below keep the card's full width. */}
						<div className="flex items-center gap-3">
							{pictured ? (
								<ProductPhoto
									src={r.imageUrl}
									label={keyLabel(r, pictured, language, t)}
								/>
							) : null}
							<div className="min-w-0 flex-1">
								<div className="flex items-baseline justify-between gap-3">
									<span className="min-w-0 font-heading font-bold break-words uppercase">
										{fields[0] ? keyLabel(r, fields[0], language, t) : null}
									</span>
									<span
										data-testid="group-card-lead"
										className="tabular-nums text-lg font-bold whitespace-nowrap"
									>
										{perUnit(r[lead], r.unit, r.currency, language)}
									</span>
								</div>
								{fields.length > 1 ? (
									<span className="block text-sm">
										{fields
											.slice(1)
											.map((f) => keyLabel(r, f, language, t))
											.join(" · ")}
									</span>
								) : null}
							</div>
						</div>
						<dl className="grid grid-cols-4 gap-1 text-xs">
							{STATS.map((s) => (
								<div key={s.key} className="flex min-w-0 flex-col">
									<dt className="text-muted-foreground">{t(s.label)}</dt>
									{/* A long figure such as "£12.99 / piece" wraps after its amount. */}
									<dd className="tabular-nums break-words">
										{s.key === "count"
											? r.count
											: perUnit(r[s.key], r.unit, r.currency, language)}
									</dd>
								</div>
							))}
						</dl>
					</li>
				))}
			</ul>
		</div>
	);
}
