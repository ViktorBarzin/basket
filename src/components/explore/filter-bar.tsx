/**
 * The Explore filter bar (explore.filters): Country, Chains, Stores,
 * Categories, Product types, brands, kinds, sources, dates, stale Prices
 * and search text. The index takes only the first four; normaliseView drops
 * the rest, so the bar hides them there. On a phone the bar folds behind
 * a "Filters (n)" button, so the answer is on the first screen.
 */

import { cn } from "@viktorbarzin/ui";
import { useEffect, useRef, useState } from "react";

import { addDays } from "#/lib/dates";
import { type Language, type Translate, typeName } from "#/lib/i18n";
import {
	type CountryCode,
	PRICE_KINDS,
	SOURCE_KINDS,
	type View,
} from "#/lib/view";
import type { listCategories } from "#/server/categories.functions";
import type { getCatalog, listExploreStores } from "#/server/explore.functions";
import { MultiPicker, type PickOption, Popover, Segmented } from "./controls";

export type Catalog = Awaited<ReturnType<typeof getCatalog>>;
export type StoreOption = Awaited<ReturnType<typeof listExploreStores>>[number];
export type CategoryList = Awaited<ReturnType<typeof listCategories>>;

type Patch = Partial<View>;

/** An empty list means "no filter": the key leaves the View. */
function list<T>(values: T[]): T[] | undefined {
	return values.length > 0 ? values : undefined;
}

export function FilterBar({
	view,
	catalog,
	stores,
	categories,
	today,
	language,
	t,
	onChange,
}: {
	view: View;
	catalog: Catalog | undefined;
	stores: readonly StoreOption[];
	categories: CategoryList | undefined;
	today: string;
	language: Language;
	t: Translate;
	onChange: (patch: Patch) => void;
}) {
	const index = view.show === "index";
	const inScope = (country: string) =>
		!view.countries || view.countries.includes(country as CountryCode);
	const bothCountries = !view.countries || view.countries.length > 1;

	const chainOptions: PickOption[] = (catalog?.chains ?? [])
		.filter((c) => inScope(c.country))
		.map((c) => ({
			value: c.key,
			label: c.name,
			...(bothCountries
				? { hint: t(`country.${c.country === "BG" ? "BG" : "GB"}`) }
				: {}),
		}));
	const categoryOptions: PickOption[] = (categories ?? []).map((c) => ({
		value: c.slug,
		label: language === "bg" ? c.nameBg : c.nameEn,
	}));
	const typeOptions: PickOption[] = (categories ?? []).flatMap((c) =>
		c.types.map((type) => ({
			value: type.slug,
			label: typeName(type, language),
			group: language === "bg" ? c.nameBg : c.nameEn,
		})),
	);
	const sourceOptions: PickOption[] = (catalog?.sources ?? [])
		.filter((s) => inScope(s.country))
		.map((s) => ({ value: s.slug, label: s.slug, hint: s.status }));
	const storeOptions: PickOption[] = stores.map((s) => ({
		value: s.id,
		label: `${s.chain}, ${s.name}`,
		hint: s.city,
	}));

	const [open, setOpen] = useState(false);
	const set = [
		view.chains,
		view.stores,
		view.categories,
		...(index
			? []
			: [
					view.types,
					view.brands,
					view.kinds,
					view.sources,
					view.sourceKinds,
					view.q,
					view.when !== "current",
					view.stale !== "include",
					view.suspect !== "exclude",
				]),
	].filter(Boolean).length;
	const hasFilters = set > 0;

	return (
		<section
			aria-label={t("explore.filters")}
			data-testid="filter-bar"
			className="flex flex-col gap-2"
		>
			<button
				type="button"
				data-testid="filters-toggle"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="w-fit rounded-full border-2 border-foreground/80 bg-card px-3.5 py-1.5 text-sm font-semibold sm:hidden"
			>
				{t("explore.filtersCount", { n: String(set) })}
			</button>
			<div
				className={cn(
					"flex-wrap items-center gap-2 sm:flex",
					open ? "flex" : "hidden",
				)}
			>
				<MultiPicker
					testId="filter-chains"
					label={t("explore.filter.chains")}
					options={chainOptions}
					selected={view.chains ?? []}
					placeholder={t("explore.filter.chains")}
					onChange={(v) => onChange({ chains: list(v) })}
				/>
				{storeOptions.length > 0 ? (
					<MultiPicker
						testId="filter-stores"
						label={t("explore.filter.stores")}
						options={storeOptions}
						selected={view.stores ?? []}
						placeholder={t("explore.filter.stores")}
						onChange={(v) => onChange({ stores: list(v) })}
					/>
				) : null}
				<MultiPicker
					testId="filter-categories"
					label={t("explore.filter.categories")}
					options={categoryOptions}
					selected={view.categories ?? []}
					placeholder={t("explore.filter.categories")}
					onChange={(v) => onChange({ categories: list(v) })}
				/>
				{index ? null : (
					<>
						<MultiPicker
							testId="filter-types"
							label={t("explore.filter.types")}
							options={typeOptions}
							selected={view.types ?? []}
							placeholder={t("explore.filter.types")}
							onChange={(v) => onChange({ types: list(v) })}
						/>
						<BrandPicker
							brands={view.brands ?? []}
							t={t}
							onChange={(v) => onChange({ brands: list(v) })}
						/>
						<MultiPicker
							testId="filter-kinds"
							label={t("explore.filter.kinds")}
							options={PRICE_KINDS.map((k) => ({
								value: k,
								label: t(`explore.kind.${k}`),
							}))}
							selected={view.kinds ?? []}
							onChange={(v) =>
								onChange({
									kinds: list(PRICE_KINDS.filter((k) => v.includes(k))),
								})
							}
						/>
						<MultiPicker
							testId="filter-sources"
							label={t("explore.filter.sources")}
							options={sourceOptions}
							selected={view.sources ?? []}
							placeholder={t("explore.filter.sources")}
							onChange={(v) => onChange({ sources: list(v) })}
						/>
						<MultiPicker
							testId="filter-sourceKinds"
							label={t("explore.filter.sourceKinds")}
							options={SOURCE_KINDS.map((k) => ({
								value: k,
								label: t(`explore.sourceKind.${k}`),
							}))}
							selected={view.sourceKinds ?? []}
							onChange={(v) =>
								onChange({
									sourceKinds: list(SOURCE_KINDS.filter((k) => v.includes(k))),
								})
							}
						/>
						<WhenPicker
							when={view.when}
							today={today}
							t={t}
							onChange={(when) => onChange({ when })}
						/>
						<Popover
							testId="filter-stale"
							active={view.stale !== "include"}
							label={`${t("explore.filter.stale")}: ${t(`explore.stale.${view.stale}`)}`}
						>
							<Segmented
								label={t("explore.filter.stale")}
								value={view.stale}
								options={(["include", "exclude", "only"] as const).map((s) => ({
									value: s,
									label: t(`explore.stale.${s}`),
								}))}
								onChange={(stale) => onChange({ stale })}
							/>
						</Popover>
						<Popover
							testId="filter-suspect"
							active={view.suspect !== "exclude"}
							label={`${t("explore.filter.suspect")}: ${t(`explore.suspect.${view.suspect}`)}`}
						>
							<p className="mb-2 max-w-64 text-xs text-muted-foreground">
								{t("explore.suspectHelp")}
							</p>
							<Segmented
								label={t("explore.filter.suspect")}
								value={view.suspect}
								options={(["exclude", "include", "only"] as const).map((s) => ({
									value: s,
									label: t(`explore.suspect.${s}`),
								}))}
								onChange={(suspect) => onChange({ suspect })}
							/>
						</Popover>
						<SearchText
							q={view.q ?? ""}
							t={t}
							onChange={(q) => onChange({ q: q.trim() ? q : undefined })}
						/>
					</>
				)}
				{hasFilters ? (
					<button
						type="button"
						data-testid="clear-filters"
						onClick={() =>
							onChange({
								chains: undefined,
								stores: undefined,
								categories: undefined,
								types: undefined,
								brands: undefined,
								kinds: undefined,
								sources: undefined,
								sourceKinds: undefined,
								q: undefined,
								when: "current",
								stale: "include",
								suspect: "exclude",
							})
						}
						className="px-2 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
					>
						{t("explore.clearAll")}
					</button>
				) : null}
			</div>
		</section>
	);
}

function BrandPicker({
	brands,
	t,
	onChange,
}: {
	brands: readonly string[];
	t: Translate;
	onChange: (brands: string[]) => void;
}) {
	const [text, setText] = useState("");
	const add = () => {
		const brand = text.trim().toLowerCase();
		if (brand && !brands.includes(brand)) onChange([...brands, brand]);
		setText("");
	};
	return (
		<Popover
			testId="filter-brands"
			active={brands.length > 0}
			label={
				<>
					{t("explore.filter.brands")}
					{brands.length > 0 ? (
						<span className="tabular-nums rounded-full bg-tag px-1.5 text-xs text-tag-foreground">
							{brands.length}
						</span>
					) : null}
				</>
			}
		>
			<form
				className="flex gap-1.5"
				onSubmit={(e) => {
					e.preventDefault();
					add();
				}}
			>
				<input
					aria-label={t("explore.brandAdd")}
					placeholder={t("explore.brandAdd")}
					value={text}
					maxLength={80}
					onChange={(e) => setText(e.target.value)}
					className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2.5 text-sm outline-none focus-visible:border-foreground"
				/>
				<button
					type="submit"
					className="rounded-md bg-foreground px-3 text-sm font-semibold text-background"
				>
					+
				</button>
			</form>
			{brands.length > 0 ? (
				<ul className="mt-2 flex flex-wrap gap-1.5">
					{brands.map((b) => (
						<li key={b}>
							<button
								type="button"
								onClick={() => onChange(brands.filter((x) => x !== b))}
								className="rounded-full border px-2.5 py-0.5 text-sm hover:border-foreground"
							>
								{b} ×
							</button>
						</li>
					))}
				</ul>
			) : null}
		</Popover>
	);
}

function WhenPicker({
	when,
	today,
	t,
	onChange,
}: {
	when: View["when"];
	today: string;
	t: Translate;
	onChange: (when: View["when"]) => void;
}) {
	const range = when === "current" ? null : when;
	return (
		<Popover
			testId="filter-when"
			active={range !== null}
			label={range ? `${range.from} → ${range.to}` : t("explore.when.current")}
		>
			<div className="flex flex-col gap-2.5">
				<Segmented
					label={t("explore.filter.when")}
					value={range ? "range" : "current"}
					options={[
						{ value: "current", label: t("explore.when.current") },
						{ value: "range", label: t("explore.when.range") },
					]}
					onChange={(v) =>
						onChange(
							v === "current"
								? "current"
								: (range ?? { from: addDays(today, -6), to: today }),
						)
					}
				/>
				{range ? (
					<div className="grid grid-cols-2 gap-2 text-sm">
						<label className="flex flex-col gap-1">
							{t("explore.when.from")}
							<input
								type="date"
								data-testid="when-from"
								value={range.from}
								max={range.to}
								onChange={(e) =>
									e.target.value && onChange({ ...range, from: e.target.value })
								}
								className="h-9 rounded-md border bg-background px-2"
							/>
						</label>
						<label className="flex flex-col gap-1">
							{t("explore.when.to")}
							<input
								type="date"
								data-testid="when-to"
								value={range.to}
								min={range.from}
								onChange={(e) =>
									e.target.value && onChange({ ...range, to: e.target.value })
								}
								className="h-9 rounded-md border bg-background px-2"
							/>
						</label>
					</div>
				) : null}
			</div>
		</Popover>
	);
}

/** Search text, sent 250 ms after the last key. */
function SearchText({
	q,
	t,
	onChange,
}: {
	q: string;
	t: Translate;
	onChange: (q: string) => void;
}) {
	const [text, setText] = useState(q);
	const latest = useRef(onChange);
	latest.current = onChange;
	// A new link or "Clear all" sets q from outside.
	useEffect(() => setText(q), [q]);
	useEffect(() => {
		if (text === q) return;
		const timer = setTimeout(() => latest.current(text), 250);
		return () => clearTimeout(timer);
	}, [text, q]);
	return (
		<label className="relative">
			<span className="sr-only">{t("explore.filter.q")}</span>
			<input
				type="search"
				data-testid="filter-q"
				aria-label={t("explore.filter.q")}
				placeholder={t("explore.textPlaceholder")}
				value={text}
				maxLength={80}
				onChange={(e) => setText(e.target.value)}
				className="h-9 w-56 rounded-full border border-foreground/25 bg-card px-3.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-foreground"
			/>
		</label>
	);
}
