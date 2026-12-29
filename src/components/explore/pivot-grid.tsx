/**
 * The Pivot tab (explore.pivot): one field as rows, another as columns, and
 * a unit price statistic or a count in each cell. A cell that mixes units
 * (kg and L) shows its count and "mixed units", never a price. The lowest
 * price in each row wears the yellow tag, but only when each row is one
 * Product type: a Category's or a Chain's lowest unit price compares
 * different items (yoghurt against cheddar), so there a note says so.
 * Labels follow the Shopper's language.
 */
import { cn } from "@viktorbarzin/ui";

import { ProductPhoto } from "#/components/product-photo";
import { fieldValueLabel, pivotRowLabel } from "#/lib/explore-labels";
import type { PivotCell } from "#/lib/explore-rows";
import { likeForLike } from "#/lib/explore-url";
import { perUnit } from "#/lib/format";
import type { Language, Translate } from "#/lib/i18n";
import {
	FIELDS,
	PIVOT_VALUES,
	stableJson,
	type View,
	type ViewField,
} from "#/lib/view";
import { fieldLabel } from "./controls";

type Pivot = NonNullable<View["pivot"]>;

export function PivotPicker({
	pivot,
	t,
	onChange,
}: {
	pivot: Pivot;
	t: Translate;
	onChange: (pivot: Pivot) => void;
}) {
	const select =
		"h-9 rounded-md border-2 border-foreground/80 bg-card px-2 text-sm font-medium";
	const fieldSelect = (
		which: "rows" | "cols",
		label: string,
		other: ViewField,
	) => (
		<label className="flex items-center gap-1.5 text-sm">
			<span className="font-heading text-xs font-bold tracking-wider uppercase">
				{label}
			</span>
			<select
				data-testid={`pivot-${which}`}
				value={pivot[which]}
				onChange={(e) => {
					const value = FIELDS.find((f) => f === e.target.value);
					if (value) onChange({ ...pivot, [which]: value });
				}}
				className={select}
			>
				{FIELDS.filter((f) => f !== other).map((f) => (
					<option key={f} value={f}>
						{fieldLabel(f, t)}
					</option>
				))}
			</select>
		</label>
	);
	return (
		<div
			data-testid="pivot-picker"
			className="flex flex-wrap items-center gap-3"
		>
			{fieldSelect("rows", t("explore.pivotRows"), pivot.cols)}
			<button
				type="button"
				aria-label={`${t("explore.pivotRows")} ⇄ ${t("explore.pivotCols")}`}
				onClick={() =>
					onChange({ ...pivot, rows: pivot.cols, cols: pivot.rows })
				}
				className="rounded-full border px-2 py-1 text-sm hover:border-foreground"
			>
				⇄
			</button>
			{fieldSelect("cols", t("explore.pivotCols"), pivot.rows)}
			<label className="flex items-center gap-1.5 text-sm">
				<span className="font-heading text-xs font-bold tracking-wider uppercase">
					{t("explore.pivotValue")}
				</span>
				<select
					data-testid="pivot-value"
					value={pivot.value}
					onChange={(e) => {
						const value = PIVOT_VALUES.find((v) => v === e.target.value);
						if (value) onChange({ ...pivot, value });
					}}
					className={select}
				>
					{PIVOT_VALUES.map((v) => (
						<option key={v} value={v}>
							{t(`explore.value.${v}`)}
						</option>
					))}
				</select>
			</label>
		</div>
	);
}

export function PivotGrid({
	view,
	cells,
	language,
	t,
}: {
	view: View;
	cells: readonly PivotCell[];
	language: Language;
	t: Translate;
}) {
	const value = view.pivot?.value ?? "min";
	const rows: Array<{
		id: string;
		label: string;
		/** explore.photos: rows by Product or Product type carry its photo. */
		imageUrl: string | null;
		cells: Map<string, PivotCell>;
	}> = [];
	const rowById = new Map<string, (typeof rows)[number]>();
	const cols = new Map<string, string>();
	for (const c of cells) {
		const id = stableJson(c.row);
		let row = rowById.get(id);
		if (!row) {
			row = {
				id,
				label: pivotRowLabel(c, language, t),
				imageUrl: null,
				cells: new Map(),
			};
			rowById.set(id, row);
			rows.push(row);
		}
		row.imageUrl ??= c.imageUrl;
		const col = c.col ?? "";
		row.cells.set(col, c);
		cols.set(
			col,
			view.pivot
				? fieldValueLabel(
						view.pivot.cols,
						c.col,
						{ label: c.colLabel, labelBg: c.colLabelBg },
						language,
						t,
					)
				: c.colLabel,
		);
	}
	const colList = [...cols.entries()].sort((a, b) => a[1].localeCompare(b[1]));
	const rowsField = view.pivot?.rows;
	const fair = rowsField ? likeForLike([rowsField], view) : false;
	const pictured = rowsField === "product" || rowsField === "type";

	return (
		<>
			{fair || value === "count" ? null : (
				<p
					data-testid="mixed-types-note"
					className="text-xs text-muted-foreground"
				>
					{t("explore.mixedTypes")}
				</p>
			)}
			<div className="overflow-x-auto rounded-lg border-2 border-foreground/80 bg-card">
				<table
					data-testid="pivot-grid"
					className="w-full border-collapse text-sm"
				>
					<thead>
						<tr>
							<th
								scope="col"
								className="sticky left-0 z-[1] border-b-2 border-foreground bg-card px-3 py-2 text-left font-heading text-xs font-bold tracking-wide uppercase"
							>
								{rowsField ? fieldLabel(rowsField, t) : ""}
							</th>
							{colList.map(([key, label]) => (
								<th
									key={key}
									scope="col"
									className="border-b-2 border-foreground px-2.5 py-2 text-right font-heading text-xs font-bold tracking-wide whitespace-nowrap uppercase"
								>
									{label}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => {
							// The yellow tag marks the lowest price, only among cells of one unit
							// and only when the row is one Product type.
							const priced = [...row.cells.values()].filter(
								(c) => !c.mixedUnits && c.value !== null,
							);
							const units = new Set(priced.map((c) => c.unit));
							const lowest =
								fair &&
								value !== "count" &&
								priced.length > 1 &&
								units.size === 1
									? Math.min(
											...priced.map((c) => c.value ?? Number.POSITIVE_INFINITY),
										)
									: null;
							return (
								<tr
									key={row.id}
									className="border-b border-dashed last:border-b-0"
								>
									<th
										scope="row"
										className="sticky left-0 z-[1] bg-card px-3 py-2 text-left font-heading font-bold"
									>
										{pictured ? (
											<span className="flex items-center gap-2.5">
												<ProductPhoto
													src={row.imageUrl}
													label={row.label}
													size="sm"
												/>
												<span className="min-w-0">{row.label}</span>
											</span>
										) : (
											row.label
										)}
									</th>
									{colList.map(([key]) => {
										const c = row.cells.get(key);
										if (!c)
											return (
												<td
													key={key}
													className="px-2.5 py-2 text-right text-muted-foreground/60"
												>
													·
												</td>
											);
										const low = lowest !== null && c.value === lowest;
										return (
											<td key={key} className="p-1 text-right">
												<span
													data-testid="pivot-cell"
													data-mixed={c.mixedUnits}
													data-lowest={low}
													className={cn(
														"tabular-nums inline-block rounded-sm px-1.5 py-1 whitespace-nowrap",
														low && "bg-tag font-bold text-tag-foreground",
													)}
												>
													{value === "count" ? (
														c.count
													) : c.mixedUnits ? (
														<span className="text-xs text-muted-foreground">
															{c.count} · {t("explore.mixedUnits")}
														</span>
													) : (
														perUnit(c.value, c.unit, c.currency, language)
													)}
												</span>
											</td>
										);
									})}
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>
		</>
	);
}
