/**
 * Small controls the Explore page shares: field and filter names in the
 * Shopper's language, a segmented switch, a multi-select pop-over and a
 * sortable column header.
 */

import { cn } from "@viktorbarzin/ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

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

/** A row of buttons, one pressed: Country, stale, dates. */
export function Segmented<T extends string>({
	label,
	value,
	options,
	onChange,
	testId,
}: {
	label: string;
	value: T;
	options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
	onChange: (value: T) => void;
	testId?: string;
}) {
	return (
		<fieldset
			data-testid={testId}
			className="flex w-fit rounded-full border-2 border-foreground/80 bg-card p-0.5 text-sm font-semibold"
		>
			<legend className="sr-only">{label}</legend>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					aria-pressed={value === o.value}
					disabled={o.disabled}
					onClick={() => onChange(o.value)}
					className={cn(
						"rounded-full px-3 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40",
						value === o.value
							? "bg-foreground text-background"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{o.label}
				</button>
			))}
		</fieldset>
	);
}

/** A pop-over that closes on a click outside it or on Escape. */
export function Popover({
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
	const ref = useRef<HTMLDetailsElement>(null);
	useEffect(() => {
		const close = (event: Event) => {
			const el = ref.current;
			if (!el?.open) return;
			if (event instanceof KeyboardEvent) {
				if (event.key === "Escape") el.open = false;
				return;
			}
			if (event.target instanceof Node && !el.contains(event.target))
				el.open = false;
		};
		document.addEventListener("pointerdown", close);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", close);
			document.removeEventListener("keydown", close);
		};
	}, []);
	return (
		<details ref={ref} data-testid={testId} className="group relative">
			<summary
				className={cn(
					"flex cursor-pointer list-none items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors select-none [&::-webkit-details-marker]:hidden",
					active
						? "border-foreground bg-foreground text-background"
						: "border-foreground/25 bg-card text-foreground hover:border-foreground/60",
				)}
			>
				{label}
				<svg
					aria-hidden="true"
					viewBox="0 0 12 12"
					className="size-3 transition-transform group-open:rotate-180"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.8"
				>
					<path d="m3 4.5 3 3 3-3" />
				</svg>
			</summary>
			<div className="absolute top-full left-0 z-20 mt-1.5 w-72 max-w-[85vw] rounded-lg border-2 border-foreground/80 bg-card p-2 shadow-[4px_4px_0_var(--foreground)]">
				{children}
			</div>
		</details>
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
	const id = useId();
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
		<Popover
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
				<input
					type="search"
					aria-label={`${label}: ${placeholder ?? ""}`}
					placeholder={placeholder}
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
					className="mb-2 h-9 w-full rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:border-foreground"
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
							<label
								htmlFor={`${id}-${o.value}`}
								className="flex cursor-pointer items-baseline gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted"
							>
								<input
									id={`${id}-${o.value}`}
									type="checkbox"
									checked={selected.includes(o.value)}
									onChange={() => toggle(o.value)}
									className="translate-y-0.5 accent-foreground"
								/>
								<span className="min-w-0 flex-1">{o.label}</span>
								{o.hint ? (
									<span className="text-xs text-muted-foreground">
										{o.hint}
									</span>
								) : null}
							</label>
						</li>,
					];
				})}
			</ul>
		</Popover>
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
		<th
			scope="col"
			aria-sort={
				active === "asc"
					? "ascending"
					: active === "desc"
						? "descending"
						: "none"
			}
			className={cn(
				"sticky top-0 z-[1] border-b-2 border-foreground bg-card px-2.5 py-2 font-heading text-xs font-bold tracking-wide whitespace-nowrap uppercase",
				align === "right" ? "text-right" : "text-left",
			)}
		>
			<button
				type="button"
				onClick={onSort}
				className={cn(
					"inline-flex items-center gap-1 hover:underline",
					align === "right" && "flex-row-reverse",
				)}
			>
				{label}
				<span aria-hidden="true" className="w-2 text-[10px]">
					{active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
				</span>
			</button>
		</th>
	);
}
