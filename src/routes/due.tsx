import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type CSSProperties, type FormEvent, useState } from "react";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { ProductPhoto } from "#/components/product-photo";
import { Button } from "#/components/ui/button";
import { type CountryCode, money, shortDate, sizeText } from "#/lib/format";
import { typeName, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { dueKeys, pinKeys, typeKeys } from "#/lib/query-keys";
import { cn } from "#/lib/utils";
import { editDue, getDueList, setTripDate } from "#/server/due.functions";
import { searchTypes } from "#/server/prices.functions";
import {
	brandsForType,
	listPinnedBrands,
	setPinnedBrand,
} from "#/server/split.functions";

interface DueSearch {
	country?: CountryCode;
}

function dueQuery(country: CountryCode | undefined) {
	return queryOptions({
		queryKey: dueKeys.list(country),
		queryFn: () => getDueList({ data: country ? { country } : {} }),
	});
}

type DueList = Awaited<ReturnType<typeof getDueList>>;

const COUNTRIES: readonly CountryCode[] = ["GB", "BG"];

/**
 * The Due list for one Country (contracts/ui.md `/due`): the open Trip's
 * date, the Product types due by then in the usual size, items added or
 * removed by hand for this Trip, and items no source prices with the last
 * price paid (due.*). With no Country in the URL it opens on the Country
 * of the latest Receipt (due.country-of-trip).
 */
export const Route = createFileRoute("/due")({
	validateSearch: (search: Record<string, unknown>): DueSearch =>
		search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {},
	loaderDeps: ({ search }) => ({ country: search.country }),
	loader: async ({ context, location, deps }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(dueQuery(deps.country));
		return { status };
	},
	component: DuePage,
});

function DuePage() {
	const { status } = Route.useLoaderData();
	const search = Route.useSearch();
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const due = useQuery({
		...dueQuery(search.country),
		refetchInterval: status.realtime ? false : app.pollMs,
		placeholderData: (previous) => previous,
	});
	const write = useMutation({
		mutationFn: (fn: () => Promise<DueList>) => fn(),
		onSuccess: (list) => {
			queryClient.setQueryData(dueKeys.list(search.country), list);
			void queryClient.invalidateQueries({ queryKey: dueKeys.all });
		},
	});
	const list = due.data;
	const country = list?.country ?? search.country ?? "GB";

	return (
		<AppShell status={status}>
			<header className="flex flex-col gap-2">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("due.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("due.lead")}</p>
			</header>

			<div className="flex flex-wrap items-end justify-between gap-3">
				<fieldset data-testid="country-switch" className="flex gap-1.5">
					<legend className="sr-only">{t("country.label")}</legend>
					{COUNTRIES.map((code) => (
						<Link
							key={code}
							to="/due"
							search={{ country: code }}
							aria-pressed={country === code}
							data-country={code}
							className={cn(
								"rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
								country === code
									? "border-foreground bg-foreground text-background"
									: "bg-paper text-muted-foreground hover:text-foreground",
							)}
						>
							{t(`country.${code}`)}
						</Link>
					))}
				</fieldset>
				{list?.trip ? (
					<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
						{t("due.tripDate")}
						<input
							type="date"
							data-testid="trip-date"
							value={list.date}
							onChange={(e) => {
								const date = e.target.value;
								const tripId = list.trip?.id;
								if (!tripId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
								write.mutate(() => setTripDate({ data: { tripId, date } }));
							}}
							className="figures h-10 rounded-md border-2 border-foreground/20 bg-background px-2 text-sm text-foreground focus:border-foreground focus:outline-none"
						/>
					</label>
				) : null}
			</div>

			{write.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{t("receipt.error", { message: write.error.message })}
				</p>
			) : null}

			{list ? (
				<DueItems
					list={list}
					busy={write.isPending}
					onRemove={(productTypeId) => {
						const tripId = list.trip?.id;
						if (!tripId) return;
						write.mutate(() =>
							editDue({ data: { tripId, productTypeId, action: "remove" } }),
						);
					}}
				/>
			) : null}

			{list?.trip ? (
				<AddDue
					country={country}
					busy={write.isPending}
					onAdd={(productTypeId, quantity) => {
						const tripId = list.trip?.id;
						if (!tripId) return;
						write.mutate(() =>
							editDue({
								data: { tripId, productTypeId, action: "add", quantity },
							}),
						);
					}}
				/>
			) : null}
		</AppShell>
	);
}

function DueItems({
	list,
	busy,
	onRemove,
}: {
	list: DueList;
	busy: boolean;
	onRemove: (productTypeId: string) => void;
}) {
	const { language, t } = useLanguage();
	const country = list.country;
	if (list.items.length === 0)
		return (
			<div
				data-testid="due-items"
				className="flex flex-col gap-1 rounded-lg border border-dashed px-4 py-8 text-center"
			>
				<p className="font-medium">{t("due.none")}</p>
				<p className="text-sm text-muted-foreground">{t("due.noneLead")}</p>
			</div>
		);
	return (
		<section className="flex flex-col gap-2">
			<p className="figures text-xs text-muted-foreground">
				{t("due.items", { n: String(list.items.length) })}
			</p>
			<ul
				data-testid="due-items"
				className="flex flex-col divide-y divide-dashed rounded-lg border bg-paper"
			>
				{list.items.map((item, i) => {
					const name = typeName(item.type, language);
					return (
						<li
							key={item.type.id}
							data-testid="due-item"
							data-type={item.type.slug}
							className="rise flex items-start gap-3 px-3.5 py-3"
							style={{ "--i": Math.min(i, 12) } as CSSProperties}
						>
							<ProductPhoto src={item.type.imageUrl} label={name} />
							<div className="flex min-w-0 flex-1 flex-col gap-1">
								<span className="flex flex-wrap items-baseline gap-x-2">
									<Link
										to="/types/$typeId"
										params={{ typeId: item.type.id }}
										search={{ country }}
										className="font-medium underline-offset-2 hover:underline"
									>
										{name}
									</Link>
									{item.quantity > 1 ? (
										<span className="figures text-sm font-bold">
											&times;{item.quantity}
										</span>
									) : null}
								</span>
								<span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
									{item.usualSize !== null ? (
										<span data-testid="usual-size">
											{t("due.usual", {
												size: sizeText(
													{
														quantity: item.usualSize,
														unit: item.type.unit,
														packCount: 1,
													},
													language,
												),
											})}
										</span>
									) : null}
									{item.nextDue ? (
										<span className="figures">
											{t("due.dueOn", {
												day: shortDate(item.nextDue, language),
											})}
										</span>
									) : null}
									{item.reason === "added" ? (
										<span className="rounded-sm bg-muted px-1 font-semibold text-foreground">
											{t("due.added")}
										</span>
									) : null}
								</span>
								<PinBrand
									productTypeId={item.type.id}
									name={name}
									country={country}
								/>
								{!item.compared ? (
									<span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
										<span
											data-testid="not-compared"
											className="rounded-sm border border-stale px-1 font-semibold text-stale uppercase"
										>
											{t("due.notCompared")}
										</span>
										{item.lastPaid ? (
											<span
												data-testid="last-paid"
												className="text-muted-foreground"
											>
												{t("due.lastPaid", {
													amount: money(
														item.lastPaid.amountMinor,
														country,
														language,
													),
													store: item.lastPaid.store.name,
													day: shortDate(item.lastPaid.day, language),
												})}
											</span>
										) : null}
									</span>
								) : null}
							</div>
							<button
								type="button"
								data-testid="due-remove"
								disabled={busy}
								aria-label={t("due.removeNamed", { name })}
								onClick={() => onRemove(item.type.id)}
								className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
							>
								<svg
									aria-hidden="true"
									viewBox="0 0 24 24"
									className="size-4"
									fill="none"
									stroke="currentColor"
									strokeWidth="2.2"
									strokeLinecap="round"
								>
									<path d="M6 6l12 12M18 6 6 18" />
								</svg>
							</button>
						</li>
					);
				})}
			</ul>
		</section>
	);
}

/** Add a Product type by hand for this Trip (due.manual-edits-kept). */
function AddDue({
	country,
	busy,
	onAdd,
}: {
	country: CountryCode;
	busy: boolean;
	onAdd: (productTypeId: string, quantity: number) => void;
}) {
	const { language, t } = useLanguage();
	const [q, setQ] = useState("");
	const [picked, setPicked] = useState<{ id: string; name: string } | null>(
		null,
	);
	const query = q.trim();
	const types = useQuery({
		queryKey: typeKeys.search(country, query),
		queryFn: () => searchTypes({ data: { country, q: query } }),
		enabled: query.length > 0 && picked === null,
		placeholderData: (previous) => previous,
	});

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!picked) return;
		const form = new FormData(event.currentTarget);
		const quantity = Math.min(
			99,
			Math.max(1, Number(form.get("quantity")) || 1),
		);
		onAdd(picked.id, quantity);
		setPicked(null);
		setQ("");
	}

	return (
		<form
			data-testid="due-add"
			onSubmit={submit}
			className="flex flex-col gap-2 rounded-lg border-2 border-dashed border-foreground/30 p-3.5"
		>
			<h2 className="font-display text-lg font-bold uppercase">
				{t("due.add")}
			</h2>
			<p className="text-xs text-muted-foreground">{t("due.addLead")}</p>
			{picked ? (
				<p className="flex items-center justify-between gap-2 rounded-md bg-tag/40 px-3 py-2 text-sm font-medium">
					<span data-testid="due-picked">{picked.name}</span>
					<button
						type="button"
						onClick={() => setPicked(null)}
						className="text-xs underline underline-offset-4"
					>
						{t("receipt.cancel")}
					</button>
				</p>
			) : (
				<>
					<label className="block">
						<span className="sr-only">{t("receipt.searchTypes")}</span>
						<input
							type="search"
							data-testid="due-search"
							value={q}
							placeholder={t("receipt.searchTypes")}
							onChange={(e) => setQ(e.target.value)}
							className="h-11 w-full rounded-md border-2 border-foreground/20 bg-background px-3 text-base focus:border-foreground focus:outline-none"
						/>
					</label>
					{query && types.data ? (
						<ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
							{types.data.map((type) => (
								<li key={type.id}>
									<button
										type="button"
										data-testid="due-option"
										onClick={() =>
											setPicked({ id: type.id, name: typeName(type, language) })
										}
										className="w-full rounded-md border px-3 py-2 text-left text-sm hover:border-foreground"
									>
										{typeName(type, language)}
									</button>
								</li>
							))}
						</ul>
					) : null}
				</>
			)}
			<div className="flex items-end gap-2">
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("due.quantity")}
					<input
						name="quantity"
						type="number"
						min={1}
						max={99}
						defaultValue={1}
						data-testid="due-quantity"
						className="figures h-10 w-20 rounded-md border-2 border-foreground/20 bg-background px-2 text-base text-foreground"
					/>
				</label>
				<Button
					type="submit"
					data-testid="due-add-button"
					disabled={!picked || busy}
				>
					{t("due.addButton")}
				</Button>
			</div>
		</form>
	);
}

/**
 * The Pinned brand of one Due list item (split.pinned-brand): "any brand"
 * by default; a tap opens the brands seen for the type in this Country.
 */
function PinBrand({
	productTypeId,
	name,
	country,
}: {
	productTypeId: string;
	name: string;
	country: CountryCode;
}) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const [open, setOpen] = useState(false);
	const pins = useQuery({
		queryKey: pinKeys.all,
		queryFn: () => listPinnedBrands(),
	});
	const brands = useQuery({
		queryKey: pinKeys.brands(productTypeId, country),
		queryFn: () => brandsForType({ data: { productTypeId, country } }),
		enabled: open,
	});
	const save = useMutation({
		mutationFn: (brand: string | null) =>
			setPinnedBrand({ data: { productTypeId, brand } }),
		onSuccess: () => {
			setOpen(false);
			void queryClient.invalidateQueries({ queryKey: dueKeys.all });
		},
	});
	const pinned = pins.data?.find(
		(p) => p.productTypeId === productTypeId,
	)?.brand;
	const options = brands.data ?? [];
	return (
		<span className="flex flex-wrap items-center gap-2 text-xs">
			<button
				type="button"
				data-testid="pin-toggle"
				aria-expanded={open}
				aria-label={t("pin.pinNamed", { name })}
				onClick={() => setOpen(!open)}
				className={cn(
					"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition-colors",
					pinned
						? "border-foreground bg-foreground text-background"
						: "border-dashed border-foreground/40 text-muted-foreground hover:text-foreground",
				)}
			>
				<svg
					aria-hidden="true"
					viewBox="0 0 24 24"
					className="size-3"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.4"
					strokeLinecap="round"
				>
					<path d="M12 17v5M8 3h8l-1 6 3 4H6l3-4z" />
				</svg>
				<span data-testid="pinned-brand">
					{pinned ? t("pin.pinned", { brand: pinned }) : t("pin.any")}
				</span>
			</button>
			{open ? (
				brands.data && options.length === 0 && !pinned ? (
					<span className="text-muted-foreground">{t("pin.none")}</span>
				) : (
					<label className="flex items-center gap-1.5">
						<span className="sr-only">{t("pin.choose")}</span>
						<select
							data-testid="pin-brand"
							value={pinned ?? ""}
							disabled={save.isPending || !brands.data}
							onChange={(e) => save.mutate(e.target.value || null)}
							className="h-8 rounded-md border-2 border-foreground/20 bg-background px-2 text-sm text-foreground"
						>
							<option value="">{t("pin.anyOption")}</option>
							{pinned && !options.includes(pinned) ? (
								<option value={pinned}>{pinned}</option>
							) : null}
							{options.map((b) => (
								<option key={b} value={b}>
									{b}
								</option>
							))}
						</select>
					</label>
				)
			) : null}
		</span>
	);
}
