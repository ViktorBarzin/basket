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
import { Button } from "#/components/ui/button";
import { type CountryCode, money } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { minorText, parseMinor } from "#/lib/money-input";
import { memberAccess } from "#/lib/page-access";
import { storeKeys } from "#/lib/query-keys";
import { cn } from "#/lib/utils";
import {
	addMyStore,
	addStore,
	listMyStores,
	listSettlements,
	removeMyStore,
	searchStores,
	setLoyaltyCard,
	setSplitSettings,
} from "#/server/stores.functions";

interface StoresSearch {
	country?: CountryCode;
}

function mineQuery(country: CountryCode) {
	return queryOptions({
		queryKey: storeKeys.mine(country),
		queryFn: () => listMyStores({ data: { country } }),
	});
}

type MyStores = Awaited<ReturnType<typeof listMyStores>>;
type StoreOption = MyStores["stores"][number];

const COUNTRIES: readonly CountryCode[] = ["GB", "BG"];

/**
 * My stores per Country (specs/003-split contracts/ui.md `/stores`): the
 * Stores a Split may use, a picker (UK: Chain, known Stores, or add one;
 * Bulgaria: town, Chain, Store), Loyalty cards as switches, N and the
 * Minimum saving (stores.*, split.max-stores-setting, split.min-saving-setting).
 */
export const Route = createFileRoute("/stores")({
	validateSearch: (search: Record<string, unknown>): StoresSearch =>
		search.country === "GB" || search.country === "BG"
			? { country: search.country }
			: {},
	loaderDeps: ({ search }) => ({ country: search.country ?? "GB" }),
	loader: async ({ context, location, deps }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(mineQuery(deps.country));
		return { status };
	},
	component: StoresPage,
});

function StoresPage() {
	const { status } = Route.useLoaderData();
	const country = Route.useSearch().country ?? "GB";
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const mine = useQuery({
		...mineQuery(country),
		refetchInterval: status.realtime ? false : app.pollMs,
		placeholderData: (previous) => previous,
	});
	const write = useMutation({
		mutationFn: (fn: () => Promise<unknown>) => fn(),
		onSettled: () => queryClient.invalidateQueries({ queryKey: storeKeys.all }),
	});
	const data = mine.data;

	return (
		<AppShell status={status}>
			<header className="flex flex-col gap-2">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("stores.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("stores.lead")}</p>
			</header>

			<div className="flex flex-wrap items-center justify-between gap-3">
				<fieldset data-testid="country-switch" className="flex gap-1.5">
					<legend className="sr-only">{t("country.label")}</legend>
					{COUNTRIES.map((code) => (
						<Link
							key={code}
							to="/stores"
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
				<Link
					to="/split"
					search={{ country }}
					className="text-sm font-medium underline underline-offset-4"
				>
					{t("stores.openSplit")}
				</Link>
			</div>

			{write.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{t("receipt.error", { message: write.error.message })}
				</p>
			) : null}

			{data ? (
				<>
					<MyStoreList
						data={data}
						busy={write.isPending}
						onRemove={(storeId) =>
							write.mutate(() => removeMyStore({ data: { storeId } }))
						}
					/>
					<StorePicker
						data={data}
						busy={write.isPending}
						onAdd={(storeId) =>
							write.mutate(() => addMyStore({ data: { storeId } }))
						}
						onAddNew={(store) => write.mutate(() => addStore({ data: store }))}
					/>
					<Cards
						data={data}
						busy={write.isPending}
						onToggle={(chainId, held) =>
							write.mutate(() => setLoyaltyCard({ data: { chainId, held } }))
						}
					/>
					<Settings
						key={`${data.country}-${data.maxStores}-${data.minSavingMinor}`}
						data={data}
						busy={write.isPending}
						onMaxStores={(maxStores) =>
							write.mutate(() => setSplitSettings({ data: { maxStores } }))
						}
						onMinSaving={(minSavingMinor) =>
							write.mutate(() =>
								setSplitSettings({
									data: { country: data.country, minSavingMinor },
								}),
							)
						}
					/>
				</>
			) : null}
		</AppShell>
	);
}

function SectionTitle({
	children,
	aside,
}: {
	children: string;
	aside?: string;
}) {
	return (
		<div className="flex items-baseline justify-between gap-3 border-b-2 border-foreground pb-1">
			<h2 className="font-display text-lg font-bold tracking-tight uppercase">
				{children}
			</h2>
			{aside ? (
				<span className="figures text-xs text-muted-foreground">{aside}</span>
			) : null}
		</div>
	);
}

function MyStoreList({
	data,
	busy,
	onRemove,
}: {
	data: MyStores;
	busy: boolean;
	onRemove: (storeId: string) => void;
}) {
	const { t } = useLanguage();
	return (
		<section className="flex flex-col gap-2">
			<SectionTitle
				aside={t("stores.count", { n: String(data.stores.length) })}
			>
				{t("stores.title")}
			</SectionTitle>
			{data.stores.length === 0 ? (
				<p
					data-testid="my-stores-empty"
					className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground"
				>
					{t("stores.none")}
				</p>
			) : (
				<ul data-testid="my-stores" className="flex flex-col gap-2">
					{data.stores.map((s, i) => (
						<li
							key={s.id}
							data-testid="my-store"
							data-store={s.id}
							className="rise flex items-center gap-3 rounded-lg border bg-paper py-2.5 pr-1.5 pl-3"
							style={{ "--i": i } as CSSProperties}
						>
							<span
								aria-hidden="true"
								className="figures grid size-7 shrink-0 place-items-center rounded-full bg-foreground text-xs font-bold text-background"
							>
								{i + 1}
							</span>
							<div className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-medium">{s.name}</span>
								<span className="truncate text-xs text-muted-foreground">
									{s.chain.name} · {s.address ?? s.city}
								</span>
							</div>
							<button
								type="button"
								data-testid="my-store-remove"
								disabled={busy}
								aria-label={t("stores.removeNamed", { name: s.name })}
								onClick={() => onRemove(s.id)}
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
					))}
				</ul>
			)}
		</section>
	);
}

const fieldClass =
	"h-11 w-full rounded-md border-2 border-foreground/20 bg-background px-3 text-base focus:border-foreground focus:outline-none";

function StorePicker({
	data,
	busy,
	onAdd,
	onAddNew,
}: {
	data: MyStores;
	busy: boolean;
	onAdd: (storeId: string) => void;
	onAddNew: (store: { chainId: string; name: string; address: string }) => void;
}) {
	const { t } = useLanguage();
	const country = data.country;
	const [chainId, setChainId] = useState("");
	const [settlement, setSettlement] = useState("");
	const [q, setQ] = useState("");
	const settlements = useQuery({
		queryKey: storeKeys.settlements(country),
		queryFn: () => listSettlements({ data: { country } }),
		enabled: country === "BG",
	});
	const filter = {
		country,
		...(chainId ? { chainId } : {}),
		...(settlement ? { settlement } : {}),
		...(q.trim() ? { q: q.trim() } : {}),
	};
	const ready = country === "GB" || settlement !== "";
	const results = useQuery({
		queryKey: storeKeys.search(country, filter),
		queryFn: () => searchStores({ data: filter }),
		enabled: ready,
		placeholderData: (previous) => previous,
	});
	const mineIds = new Set(data.stores.map((s) => s.id));

	return (
		<section
			data-testid="store-picker"
			className="flex flex-col gap-3 rounded-lg border-2 border-dashed border-foreground/30 p-3.5"
		>
			<h2 className="font-display text-lg font-bold uppercase">
				{t("stores.pick")}
			</h2>
			<p className="text-xs text-muted-foreground">
				{t(country === "BG" ? "stores.pickLeadBG" : "stores.pickLeadGB")}
			</p>
			<div className="grid gap-2 sm:grid-cols-2">
				{country === "BG" ? (
					<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
						{t("stores.settlement")}
						<select
							data-testid="pick-settlement"
							value={settlement}
							onChange={(e) => setSettlement(e.target.value)}
							className={fieldClass}
						>
							<option value="">{t("stores.chooseSettlement")}</option>
							{(settlements.data ?? []).map((s) => (
								<option key={s.code} value={s.code}>
									{s.city} ({s.stores})
								</option>
							))}
						</select>
					</label>
				) : null}
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("stores.chain")}
					<select
						data-testid="pick-chain"
						value={chainId}
						onChange={(e) => setChainId(e.target.value)}
						className={fieldClass}
					>
						<option value="">{t("stores.anyChain")}</option>
						{data.chains.map((c) => (
							<option key={c.id} value={c.id}>
								{c.name}
							</option>
						))}
					</select>
				</label>
				<label
					className={cn(
						"flex flex-col gap-1 text-xs font-semibold text-muted-foreground",
						country === "GB" && "sm:col-span-1",
					)}
				>
					{t("stores.search")}
					<input
						type="search"
						data-testid="pick-search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						className={fieldClass}
					/>
				</label>
			</div>
			{ready && results.data ? (
				results.data.length === 0 ? (
					<p className="text-sm text-muted-foreground">{t("stores.noMatch")}</p>
				) : (
					<ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
						{results.data.map((s: StoreOption) => {
							const added = mineIds.has(s.id);
							return (
								<li key={s.id}>
									<button
										type="button"
										data-testid="store-option"
										data-store={s.id}
										disabled={busy || added}
										onClick={() => onAdd(s.id)}
										className="flex w-full items-center gap-3 rounded-md border bg-background px-3 py-2 text-left text-sm transition-colors hover:border-foreground disabled:opacity-60"
									>
										<span className="flex min-w-0 flex-1 flex-col">
											<span className="truncate font-medium">{s.name}</span>
											<span className="truncate text-xs text-muted-foreground">
												{s.chain.name} · {s.address ?? s.city}
											</span>
										</span>
										<span className="shrink-0 text-xs font-semibold uppercase">
											{added ? t("stores.inMine") : `+ ${t("stores.add")}`}
										</span>
									</button>
								</li>
							);
						})}
					</ul>
				)
			) : null}
			{country === "GB" ? (
				<NewStore chains={data.chains} busy={busy} onAdd={onAddNew} />
			) : null}
		</section>
	);
}

function NewStore({
	chains,
	busy,
	onAdd,
}: {
	chains: MyStores["chains"];
	busy: boolean;
	onAdd: (store: { chainId: string; name: string; address: string }) => void;
}) {
	const { t } = useLanguage();
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const chainId = String(form.get("chainId") ?? "");
		const name = String(form.get("name") ?? "").trim();
		const address = String(form.get("address") ?? "").trim();
		if (!chainId || !name || !address) return;
		onAdd({ chainId, name, address });
		event.currentTarget.reset();
	}
	return (
		<details className="group rounded-md border bg-paper">
			<summary
				data-testid="new-store-open"
				className="cursor-pointer px-3 py-2 text-sm font-medium underline-offset-4 hover:underline"
			>
				{t("stores.new")}
			</summary>
			<form
				data-testid="new-store"
				onSubmit={submit}
				className="flex flex-col gap-2 px-3 pb-3"
			>
				<p className="text-xs text-muted-foreground">{t("stores.newLead")}</p>
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("stores.chain")}
					<select
						name="chainId"
						data-testid="new-store-chain"
						required
						className={fieldClass}
					>
						{chains.map((c) => (
							<option key={c.id} value={c.id}>
								{c.name}
							</option>
						))}
					</select>
				</label>
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("stores.name")}
					<input
						name="name"
						data-testid="new-store-name"
						required
						maxLength={120}
						className={fieldClass}
					/>
				</label>
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("stores.address")}
					<input
						name="address"
						data-testid="new-store-address"
						required
						maxLength={200}
						className={fieldClass}
					/>
				</label>
				<Button
					type="submit"
					data-testid="new-store-add"
					disabled={busy}
					className="self-start"
				>
					{t("stores.addNew")}
				</Button>
			</form>
		</details>
	);
}

function Cards({
	data,
	busy,
	onToggle,
}: {
	data: MyStores;
	busy: boolean;
	onToggle: (chainId: string, held: boolean) => void;
}) {
	const { t } = useLanguage();
	return (
		<section className="flex flex-col gap-2">
			<SectionTitle>{t("stores.cards")}</SectionTitle>
			<p className="text-xs text-muted-foreground">{t("stores.cardsLead")}</p>
			{data.cards.length === 0 ? (
				<p className="text-sm text-muted-foreground">{t("stores.cardsNone")}</p>
			) : (
				<ul className="grid gap-2 sm:grid-cols-2">
					{data.cards.map((c) => (
						<li key={c.chainId}>
							<button
								type="button"
								role="switch"
								aria-checked={c.held}
								data-testid="loyalty-card"
								data-chain={c.chain}
								disabled={busy}
								onClick={() => onToggle(c.chainId, !c.held)}
								className={cn(
									"flex w-full items-center justify-between gap-3 rounded-lg border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-60",
									c.held
										? "border-card-price bg-card-price/10"
										: "border-border bg-paper hover:border-foreground/40",
								)}
							>
								<span className="flex flex-col">
									<span className="font-semibold">{c.cardName}</span>
									<span className="text-xs text-muted-foreground">
										{c.chain}
									</span>
								</span>
								<span
									aria-hidden="true"
									className={cn(
										"relative h-6 w-10 shrink-0 rounded-full transition-colors",
										c.held ? "bg-card-price" : "bg-muted",
									)}
								>
									<span
										className={cn(
											"absolute top-0.5 size-5 rounded-full bg-background shadow transition-all",
											c.held ? "left-[1.125rem]" : "left-0.5",
										)}
									/>
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function Settings({
	data,
	busy,
	onMaxStores,
	onMinSaving,
}: {
	data: MyStores;
	busy: boolean;
	onMaxStores: (n: number) => void;
	onMinSaving: (minor: number) => void;
}) {
	const { language, t } = useLanguage();
	const [text, setText] = useState(minorText(data.minSavingMinor));
	const parsed = parseMinor(text);
	const valid = parsed !== null && parsed >= 0;
	return (
		<section className="flex flex-col gap-4">
			<SectionTitle>{t("stores.settings")}</SectionTitle>
			<div className="flex flex-col gap-1.5">
				<span className="text-sm font-semibold">{t("stores.maxStores")}</span>
				<span className="text-xs text-muted-foreground">
					{t("stores.maxStoresLead")}
				</span>
				<fieldset data-testid="max-stores" className="flex gap-1.5">
					<legend className="sr-only">{t("stores.maxStores")}</legend>
					{[1, 2, 3, 4, 5].map((n) => (
						<button
							key={n}
							type="button"
							aria-pressed={data.maxStores === n}
							data-n={n}
							disabled={busy}
							onClick={() => onMaxStores(n)}
							className={cn(
								"figures grid size-11 place-items-center rounded-md border-2 text-lg font-bold transition-colors",
								data.maxStores === n
									? "border-foreground bg-foreground text-background"
									: "border-foreground/20 bg-paper hover:border-foreground",
							)}
						>
							{n}
						</button>
					))}
				</fieldset>
			</div>
			<form
				className="flex flex-col gap-1.5"
				onSubmit={(e) => {
					e.preventDefault();
					if (valid && parsed !== null) onMinSaving(parsed);
				}}
			>
				<label htmlFor="min-saving" className="text-sm font-semibold">
					{t("stores.minSaving")}
				</label>
				<span className="text-xs text-muted-foreground">
					{t("stores.minSavingLead")}{" "}
					<span className="figures">
						({money(data.minSavingMinor, data.country, language)})
					</span>
				</span>
				<div className="flex items-center gap-2">
					<span className="figures text-lg font-bold">
						{data.currency === "GBP" ? "£" : "€"}
					</span>
					<input
						id="min-saving"
						data-testid="min-saving"
						inputMode="decimal"
						value={text}
						aria-invalid={!valid}
						onChange={(e) => setText(e.target.value)}
						className="figures h-11 w-28 rounded-md border-2 border-foreground/20 bg-background px-3 text-base focus:border-foreground focus:outline-none"
					/>
					<Button
						type="submit"
						data-testid="min-saving-save"
						disabled={busy || !valid}
					>
						{t("stores.save")}
					</Button>
				</div>
			</form>
		</section>
	);
}
