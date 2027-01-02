/**
 * Small controls the Explore page shares: field and filter names in the
 * Shopper's language, a filter pop-over, a multi-select in one and a
 * sortable column header.
 */

import {
	buttonVariants,
	Checkbox,
	cn,
	Input,
	Label,
	Popover,
	PopoverContent,
	PopoverTrigger,
	TableHead,
} from "@viktorbarzin/ui";
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { MessageKey, Translate } from "#/lib/i18n";
import type { FilterKey, SortItem, ViewField } from "#/lib/view";

const FIELD_MESSAGE: Record<ViewField | "unit", MessageKey> = {
	country: "explore.field.country",
	chain: "explore.col.chain",
	store: "explore.col.store",
	category: "explore.col.category",
	type: "explore.col.type",
	product: "explore.col.product",
	brand: "explore.field.brand",
	kind: "explore.col.kind",
	source: "explore.col.source",
	sourceKind: "explore.field.sourceKind",
	unit: "explore.field.unit",
};

export function fieldLabel(field: ViewField | "unit", t: Translate): string {
	return t(FIELD_MESSAGE[field]);
}

export function filterLabel(key: FilterKey, t: Translate): string {
	return t(`explore.filter.${key}`);
}

/** A filter button that opens a pop-over; `active` marks a filter in use. */
export function FilterPopover({
	label,
	active,
	testId,
	children,
}: {
	label: ReactNode;
	active: boolean;
	testId?: string;
	children: ReactNode;
}) {
	return (
		<Popover>
			<PopoverTrigger
				data-testid={testId}
				className={cn(
					buttonVariants({
						variant: active ? "default" : "outline",
						size: "sm",
					}),
					"group/filter",
				)}
			>
				{label}
				<ChevronDownIcon
					aria-hidden="true"
					className="size-3 transition-transform group-data-[popup-open]/filter:rotate-180"
				/>
			</PopoverTrigger>
			<PopoverContent
				align="start"
				data-testid={testId ? `${testId}-panel` : undefined}
				className="max-w-[85vw] p-2"
			>
				{children}
			</PopoverContent>
		</Popover>
	);
}

export interface PickOption {
	value: string;
	label: string;
	hint?: string;
	group?: string;
}

/** Many of a list: Chains, Categories, Product types, Sources. */
export function MultiPicker({
	label,
	options,
	selected,
	onChange,
	testId,
	placeholder,
}: {
	label: string;
	options: readonly PickOption[];
	selected: readonly string[];
	onChange: (values: string[]) => void;
	testId: string;
	placeholder?: string;
}) {
	const [filter, setFilter] = useState("");
	const needle = filter.trim().toLocaleLowerCase();
	const shown = needle
		? options.filter(
				(o) =>
					o.label.toLocaleLowerCase().includes(needle) ||
					o.value.includes(needle),
			)
		: options;
	const toggle = (value: string) =>
		onChange(
			selected.includes(value)
				? selected.filter((v) => v !== value)
				: [...selected, value],
		);
	let lastGroup: string | undefined;
	return (
		<FilterPopover
			testId={testId}
			active={selected.length > 0}
			label={
				<>
					{label}
					{selected.length > 0 ? (
						<span className="tabular-nums rounded-full bg-tag px-1.5 text-xs text-tag-foreground">
							{selected.length}
						</span>
					) : null}
				</>
			}
		>
			{options.length > 10 ? (
				<Input
					type="search"
					aria-label={`${label}: ${placeholder ?? ""}`}
					placeholder={placeholder}
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
					className="mb-2"
				/>
			) : null}
			<ul className="flex max-h-72 flex-col overflow-y-auto">
				{shown.map((o) => {
					const header =
						o.group && o.group !== lastGroup ? (
							<li
								key={`g:${o.group}`}
								className="px-1.5 pt-2 pb-1 font-heading text-[11px] font-bold tracking-wider text-muted-foreground uppercase"
							>
								{o.group}
							</li>
						) : null;
					lastGroup = o.group;
					return [
						header,
						<li key={o.value}>
							<Label className="cursor-pointer rounded-md px-1.5 py-1 font-normal hover:bg-muted">
								<Checkbox
									checked={selected.includes(o.value)}
									onCheckedChange={() => toggle(o.value)}
								/>
								<span className="min-w-0 flex-1">{o.label}</span>
								{o.hint ? (
									<span className="text-xs text-muted-foreground">
										{o.hint}
									</span>
								) : null}
							</Label>
						</li>,
					];
				})}
			</ul>
		</FilterPopover>
	);
}

/** A column header that sorts the View; the arrow shows the active sort. */
export function SortHeader({
	label,
	active,
	onSort,
	align = "left",
}: {
	label: string;
	active: SortItem["dir"] | null;
	onSort: () => void;
	align?: "left" | "right";
}) {
	return (
		<TableHead
			scope="col"
			aria-sort={
				active === "asc"
					? "ascending"
					: active === "desc"
						? "descending"
						: "none"
			}
			className={cn(
				"sticky top-0 z-[1] border-b bg-card px-2.5",
				align === "right" && "text-right",
			)}
		>
			<button
				type="button"
				onClick={onSort}
				className={cn(
					"inline-flex items-center gap-1 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
					align === "right" && "flex-row-reverse",
				)}
			>
				{label}
				<span aria-hidden="true" className="w-2 text-[10px]">
					{active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
				</span>
			</button>
		</TableHead>
	);
}
