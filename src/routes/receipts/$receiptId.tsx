import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import {
	LineEditor,
	type LineInput,
	type TypeChoice,
	TypePicker,
} from "#/components/receipts/line-editor";
import { receiptQuery, UUID } from "#/components/receipts/queries";
import {
	amount,
	Rule,
	receiptCountry,
	Slip,
	StatusChip,
} from "#/components/receipts/receipt-bits";
import {
	type StorePick,
	StorePicker,
} from "#/components/receipts/store-picker";
import {
	type LineView,
	type ReceiptView,
	useReceiptWrite,
} from "#/components/receipts/use-receipt-write";
import { Button } from "#/components/ui/button";
import { type CountryCode, shortDateTime } from "#/lib/format";
import { type Language, typeName, useLanguage } from "#/lib/i18n";
import { minorText, parseMinor } from "#/lib/money-input";
import { memberAccess } from "#/lib/page-access";
import { dueKeys, receiptKeys } from "#/lib/query-keys";
import { submitReceipt } from "#/lib/receipt-upload";
import { cn } from "#/lib/utils";
import {
	addLine,
	confirmReceipt,
	deleteLine,
	setReceiptStore,
	updateLine,
	updateReceiptDetails,
} from "#/server/receipts.functions";

/**
 * One Receipt (contracts/ui.md `/receipts/$receiptId`): the photo tiles
 * stacked beside the lines Basket read, the Store picker, each line's
 * Product or Product type, the parts it could not read, the total check,
 * and Confirm (receipt.reads-lines, receipt.shopper-confirms,
 * receipt.unreadable-said, receipt.total-check, match.shopper-corrects).
 */
export const Route = createFileRoute("/receipts/$receiptId")({
	loader: async ({ context, params, location }) => {
		const status = await memberAccess(location.href);
		if (!UUID.test(params.receiptId)) return { status, found: false };
		const found = await context.queryClient
			.ensureQueryData(receiptQuery(params.receiptId))
			.then(() => true)
			.catch(() => false);
		return { status, found };
	},
	component: ReceiptPage,
});

function ReceiptPage() {
	const { status, found } = Route.useLoaderData();
	const { receiptId } = Route.useParams();
	const { t } = useLanguage();
	const receipt = useQuery({
		...receiptQuery(receiptId),
		enabled: found,
		refetchInterval: (query) => {
			const s = query.state.data?.status;
			if (s === "reading") return 2_000;
			return status.realtime ? false : app.pollMs;
		},
	});

	return (
		<AppShell status={status} wide>
			<div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
				<Link
					to="/receipts"
					className="self-start text-sm text-muted-foreground hover:text-foreground"
				>
					&larr; {t("receipt.back")}
				</Link>
				{!found || !receipt.data ? (
					<p
						data-testid="receipt-not-found"
						className="rounded-lg border border-dashed px-4 py-8 text-center text-muted-foreground"
					>
						{t("receipt.notFound")}
					</p>
				) : (
					<ReceiptBody receipt={receipt.data} />
				)}
			</div>
		</AppShell>
	);
}

/** "Tesco Shoreditch", or the Store name alone when it already names the Chain. */
function storeTitle(chain: string | null, store: string): string {
	return chain && !store.toLowerCase().includes(chain.toLowerCase())
		? `${chain} ${store}`
		: store;
}

function ReceiptBody({ receipt }: { receipt: ReceiptView }) {
	const { language, t } = useLanguage();
	const country = receiptCountry(receipt.currency, receipt.chain?.countryCode);
	const title = receipt.store
		? storeTitle(receipt.chain?.name ?? null, receipt.store.name)
		: (receipt.chain?.name ?? receipt.readStore?.name ?? t("receipts.title"));

	return (
		<>
			<header className="flex flex-wrap items-start justify-between gap-3">
				<div className="flex min-w-0 flex-col gap-1">
					<h1
						data-testid="receipt-title"
						className="font-display text-3xl leading-none font-bold tracking-tight uppercase"
					>
						{title}
					</h1>
					{receipt.purchasedAt ? (
						<p className="figures text-sm text-muted-foreground">
							{shortDateTime(receipt.purchasedAt, country, language)}
						</p>
					) : null}
				</div>
				<StatusChip status={receipt.status} />
			</header>
			<div className="grid items-start gap-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
				<Photo receipt={receipt} />
				<div className="flex min-w-0 flex-col gap-5">
					{receipt.status === "uploading" ? (
						<Uploading receipt={receipt} />
					) : receipt.status === "reading" ? (
						<Reading />
					) : receipt.status === "failed" ? (
						<Failed receipt={receipt} />
					) : (
						<Review receipt={receipt} country={country} />
					)}
				</div>
			</div>
		</>
	);
}

/** The stored tiles, stacked in paper order (receipt.keeps-photo). */
function Photo({ receipt }: { receipt: ReceiptView }) {
	const { t } = useLanguage();
	if (receipt.tiles.length === 0) return null;
	const tiles = (
		<ol
			className={cn(
				"mx-auto flex w-full max-w-72 flex-col",
				receipt.status === "reading" && "scanning",
			)}
		>
			{receipt.tiles.map((tile) => (
				<li key={tile.position} className="-mt-[6%] first:mt-0">
					<img
						data-testid="receipt-tile"
						src={tile.url}
						alt={t("receipt.photoPart", { n: String(tile.position + 1) })}
						loading="lazy"
						className="block w-full border border-foreground/10 bg-paper"
					/>
				</li>
			))}
		</ol>
	);
	return (
		<>
			<details className="group rounded-lg border bg-paper md:hidden">
				<summary className="flex cursor-pointer items-center justify-between px-3.5 py-2.5 text-sm font-semibold">
					{t("receipt.photo")}
					<span className="figures text-xs text-muted-foreground">
						{receipt.tiles.length}
					</span>
				</summary>
				<div className="px-3.5 pb-3.5">{tiles}</div>
			</details>
			<div className="sticky top-32 hidden max-h-[calc(100dvh-9rem)] overflow-y-auto rounded-lg border bg-paper p-3 md:block">
				{tiles}
			</div>
		</>
	);
}

function Uploading({ receipt }: { receipt: ReceiptView }) {
	const { t } = useLanguage();
	return (
		<Slip className="flex flex-col gap-3">
			<p className="text-sm">{t("receipt.uploadingLead")}</p>
			<Button asChild className="self-start">
				<Link to="/receipts/new" search={{ receipt: receipt.id }}>
					{t("receipt.continueUpload")}
				</Link>
			</Button>
		</Slip>
	);
}

function Reading() {
	const { t } = useLanguage();
	return (
		<Slip testId="receipt-reading" className="flex flex-col gap-2">
			<h2 className="font-display text-xl font-bold uppercase">
				{t("receipt.readingTitle")}
			</h2>
			<p className="text-sm text-muted-foreground">
				{t("receipt.readingLead")}
			</p>
			<div className="mt-2 flex gap-1" aria-hidden="true">
				{[0, 1, 2].map((i) => (
					<span
						key={i}
						className="size-2 animate-pulse rounded-full bg-foreground"
						style={{ animationDelay: `${i * 200}ms` }}
					/>
				))}
			</div>
		</Slip>
	);
}

function Failed({ receipt }: { receipt: ReceiptView }) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const again = useMutation({
		mutationFn: () => submitReceipt(receipt.id),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: receiptKeys.all }),
	});
	return (
		<Slip className="flex flex-col gap-3">
			<h2 className="font-display text-xl font-bold uppercase">
				{t("receipt.failedTitle")}
			</h2>
			{receipt.readError ? (
				<p className="font-figures text-xs break-words text-muted-foreground">
					{receipt.readError}
				</p>
			) : null}
			<Button
				className="self-start"
				disabled={again.isPending}
				onClick={() => again.mutate()}
			>
				{t("receipt.readAgain")}
			</Button>
		</Slip>
	);
}

function Review({
	receipt,
	country,
}: {
	receipt: ReceiptView;
	country: CountryCode;
}) {
	const { language, t } = useLanguage();
	const write = useReceiptWrite(receipt.id);
	const open = receipt.status === "read" || receipt.status === "unreadable";
	const linesEditable = open || receipt.status === "confirmed";
	const [changingStore, setChangingStore] = useState(false);
	const [adding, setAdding] = useState(false);
	const items = receipt.lines.filter((l) => l.kind === "item");
	const typeCountry: CountryCode =
		receipt.countryCode === "BG" || receipt.chain?.countryCode === "BG"
			? "BG"
			: receipt.chain || receipt.countryCode
				? "GB"
				: country;

	const pickStore = (pick: StorePick) =>
		write.mutate(
			() => setReceiptStore({ data: { receiptId: receipt.id, ...pick } }),
			{ onSuccess: () => setChangingStore(false) },
		);

	return (
		<>
			{receipt.status === "confirmed" ? (
				<p
					data-testid="receipt-confirmed"
					className="rounded-lg border-2 border-foreground bg-foreground px-4 py-3 text-sm font-medium text-background"
				>
					{t("receipt.confirmed")}
				</p>
			) : null}
			{receipt.status === "duplicate" ? (
				<div
					data-testid="receipt-duplicate"
					className="flex flex-col gap-1.5 rounded-lg border-2 border-stale px-4 py-3 text-sm"
				>
					<p className="font-medium">{t("receipt.duplicate")}</p>
					{receipt.duplicateOf ? (
						<Link
							to="/receipts/$receiptId"
							params={{ receiptId: receipt.duplicateOf }}
							data-testid="duplicate-of"
							className="self-start font-semibold underline underline-offset-4"
						>
							{t("receipt.openOriginal")}
						</Link>
					) : null}
				</div>
			) : null}

			{receipt.unreadable.length > 0 ? (
				<section
					data-testid="unreadable"
					className="flex flex-col gap-2 rounded-lg border-2 border-promo bg-paper px-4 py-3"
				>
					<h2 className="font-display text-lg font-bold text-promo uppercase">
						{t("receipt.unreadableTitle")}
					</h2>
					<ul className="flex flex-col gap-1 text-sm">
						{receipt.unreadable.map((part) => (
							<li
								key={`${part.where}-${part.reason}`}
								data-testid="unreadable-part"
								className="flex gap-2"
							>
								<span aria-hidden="true" className="text-promo">
									&#9632;
								</span>
								<span>
									<span className="font-semibold">{part.where}</span>:{" "}
									{part.reason}
								</span>
							</li>
						))}
					</ul>
					<p className="text-xs text-muted-foreground">
						{t("receipt.unreadableLead")}
					</p>
					{open ? (
						<Button asChild variant="outline" className="self-start">
							<Link
								to="/receipts/new"
								search={{ receipt: receipt.id }}
								data-testid="new-photo"
							>
								{t("receipt.newPhoto")}
							</Link>
						</Button>
					) : null}
				</section>
			) : null}

			<Slip testId="receipt-slip" className="flex flex-col">
				<section className="flex flex-col gap-2">
					<div className="flex items-baseline justify-between gap-2">
						<h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
							{t("receipt.store")}
						</h2>
						{open && receipt.store && !changingStore ? (
							<button
								type="button"
								onClick={() => setChangingStore(true)}
								className="text-xs font-semibold underline underline-offset-4"
							>
								{t("receipt.changeStore")}
							</button>
						) : null}
					</div>
					{receipt.store && !changingStore ? (
						<p data-testid="receipt-store" className="flex flex-col">
							<span className="font-display text-lg font-bold uppercase">
								{storeTitle(receipt.chain?.name ?? null, receipt.store.name)}
							</span>
							<span className="text-xs text-muted-foreground">
								{[receipt.store.address, receipt.store.city]
									.filter(Boolean)
									.join(", ")}
							</span>
						</p>
					) : open ? (
						<>
							{!receipt.store ? (
								<p className="text-sm font-medium">
									{t("receipt.pickStoreLead")}
								</p>
							) : null}
							<StorePicker
								receipt={receipt}
								busy={write.isPending}
								onPick={pickStore}
								onCancel={
									changingStore ? () => setChangingStore(false) : undefined
								}
							/>
						</>
					) : (
						<p className="text-sm text-muted-foreground">
							{t("receipts.noStore")}
						</p>
					)}
				</section>
				<Rule />
				<Details receipt={receipt} country={country} editable={open} />
				<Rule />
				<section className="flex flex-col gap-2">
					<h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
						{t("receipt.lines")}
					</h2>
					{receipt.lines.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{t("receipt.noLines")}
						</p>
					) : null}
					<ol data-testid="receipt-lines" className="flex flex-col">
						{receipt.lines.map((line) => (
							<Line
								key={line.id}
								line={line}
								receipt={receipt}
								items={items}
								country={country}
								typeCountry={typeCountry}
								editable={linesEditable}
							/>
						))}
					</ol>
					{linesEditable ? (
						adding ? (
							<LineEditor
								line={null}
								items={items}
								busy={write.isPending}
								onCancel={() => setAdding(false)}
								onSave={(input) =>
									write.mutate(
										() =>
											addLine({ data: { receiptId: receipt.id, ...input } }),
										{ onSuccess: () => setAdding(false) },
									)
								}
							/>
						) : (
							<button
								type="button"
								data-testid="add-line"
								onClick={() => setAdding(true)}
								className="mt-1 self-start rounded-md border-2 border-dashed border-foreground/30 px-3 py-2 text-sm font-semibold hover:border-foreground"
							>
								+ {t("receipt.addLine")}
							</button>
						)
					) : null}
				</section>
				<Rule />
				<Totals receipt={receipt} country={country} language={language} />
			</Slip>

			{write.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{t("receipt.error", { message: write.error.message })}
				</p>
			) : null}

			{open ? <ConfirmBar receipt={receipt} /> : null}
		</>
	);
}

function localInput(iso: string | null): string {
	if (!iso) return "";
	const d = new Date(iso);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The date and total, editable before confirm when the read missed them. */
function Details({
	receipt,
	country,
	editable,
}: {
	receipt: ReceiptView;
	country: CountryCode;
	editable: boolean;
}) {
	const { language, t } = useLanguage();
	const write = useReceiptWrite(receipt.id);
	const [dirty, setDirty] = useState(false);

	function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const when = String(form.get("purchasedAt") ?? "");
		const total = parseMinor(String(form.get("total") ?? ""));
		const date = when ? new Date(when) : null;
		write.mutate(
			() =>
				updateReceiptDetails({
					data: {
						receiptId: receipt.id,
						...(date && !Number.isNaN(date.getTime())
							? { purchasedAt: date.toISOString() }
							: {}),
						...(total !== null && total >= 0 ? { totalMinor: total } : {}),
					},
				}),
			{ onSuccess: () => setDirty(false) },
		);
	}

	if (!editable)
		return (
			<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
				<dt className="text-muted-foreground">{t("receipt.date")}</dt>
				<dd className="figures text-right">
					{shortDateTime(receipt.purchasedAt, country, language) || "-"}
				</dd>
				{receipt.receiptNumber ? (
					<>
						<dt className="text-muted-foreground">{t("receipt.number")}</dt>
						<dd className="figures text-right">{receipt.receiptNumber}</dd>
					</>
				) : null}
			</dl>
		);

	return (
		<form
			onSubmit={save}
			onChange={() => setDirty(true)}
			className="grid grid-cols-2 gap-2"
		>
			<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
				{t("receipt.date")}
				<input
					type="datetime-local"
					name="purchasedAt"
					data-testid="receipt-date"
					defaultValue={localInput(receipt.purchasedAt)}
					className={cn(
						"figures h-11 w-full min-w-0 rounded-md border-2 bg-background px-2 text-sm text-foreground focus:border-foreground focus:outline-none",
						receipt.purchasedAt ? "border-foreground/20" : "border-promo",
					)}
				/>
			</label>
			<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
				{t("receipt.total")}
				<input
					name="total"
					inputMode="decimal"
					data-testid="receipt-total-input"
					defaultValue={
						receipt.totalMinor === null ? "" : minorText(receipt.totalMinor)
					}
					className="figures h-11 w-full rounded-md border-2 border-foreground/20 bg-background px-2 text-right text-base text-foreground focus:border-foreground focus:outline-none"
				/>
			</label>
			{dirty ? (
				<Button
					type="submit"
					size="sm"
					className="col-span-2 justify-self-start"
					disabled={write.isPending}
				>
					{t("receipt.save")}
				</Button>
			) : null}
			{write.isError ? (
				<p role="alert" className="col-span-2 text-sm text-destructive">
					{t("receipt.error", { message: write.error.message })}
				</p>
			) : null}
		</form>
	);
}

function quantityText(line: LineView, language: Language): string {
	const n = new Intl.NumberFormat(language === "bg" ? "bg-BG" : "en-GB", {
		maximumFractionDigits: 3,
	}).format(line.quantity);
	if (line.quantityUnit === "kg") return `${n} kg`;
	return line.quantity === 1 ? "" : `${n} x`;
}

function Line({
	line,
	receipt,
	items,
	country,
	typeCountry,
	editable,
}: {
	line: LineView;
	receipt: ReceiptView;
	items: LineView[];
	country: CountryCode;
	typeCountry: CountryCode;
	editable: boolean;
}) {
	const { language, t } = useLanguage();
	const write = useReceiptWrite(receipt.id);
	const [mode, setMode] = useState<"view" | "edit" | "type">("view");
	const adjusting = line.kind !== "item";
	const effective =
		line.kind === "item" &&
		line.effectiveAmountMinor !== null &&
		line.effectiveAmountMinor !== line.amountMinor
			? line.effectiveAmountMinor
			: null;
	const qty = quantityText(line, language);

	const save = (input: LineInput) =>
		write.mutate(() => updateLine({ data: { lineId: line.id, ...input } }), {
			onSuccess: () => setMode("view"),
		});
	const pick = (choice: TypeChoice) =>
		write.mutate(
			() =>
				updateLine({
					data:
						"productId" in choice
							? { lineId: line.id, productId: choice.productId }
							: {
									lineId: line.id,
									productId: null,
									productTypeId: choice.productTypeId,
								},
				}),
			{ onSuccess: () => setMode("view") },
		);

	return (
		<li
			data-testid="receipt-line"
			data-kind={line.kind}
			className={cn(
				"flex flex-col gap-1.5 border-b border-dotted border-foreground/15 py-2.5 last:border-0",
				adjusting && "ml-4 border-l-2 border-l-foreground/15 pl-3",
			)}
		>
			<div className="flex items-start gap-3">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<span
						data-testid="line-name-text"
						className="font-figures text-sm break-words uppercase"
					>
						{line.name}
					</span>
					<span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
						{qty ? (
							<span data-testid="line-quantity-text" className="figures">
								{qty}
							</span>
						) : null}
						{adjusting ? (
							<span
								className={cn(
									"rounded-sm px-1 font-semibold",
									line.kind === "discount"
										? "bg-promo/10 text-promo"
										: "bg-muted text-foreground",
								)}
							>
								{t(`receipt.kind.${line.kind}`)}
							</span>
						) : null}
						{line.edited ? <span>{t("receipt.edited")}</span> : null}
					</span>
				</div>
				<div className="flex shrink-0 flex-col items-end">
					<span
						data-testid="line-amount-text"
						className={cn(
							"figures text-sm font-semibold",
							line.amountMinor < 0 && "text-promo",
							effective !== null &&
								"text-xs text-muted-foreground line-through",
						)}
					>
						{amount(line.amountMinor, country, language)}
					</span>
					{effective !== null ? (
						<span className="figures text-sm font-semibold">
							{amount(effective, country, language)}
						</span>
					) : null}
				</div>
			</div>
			{line.kind === "item" ? (
				<div className="flex flex-wrap items-center gap-1.5">
					<button
						type="button"
						data-testid="line-type"
						disabled={!editable}
						onClick={() => setMode(mode === "type" ? "view" : "type")}
						className={cn(
							"inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-left text-xs transition-colors enabled:hover:border-foreground",
							line.productType
								? "bg-background"
								: "border-promo border-dashed font-semibold text-promo",
						)}
					>
						<span className="truncate">
							{line.product
								? line.product.name
								: line.productType
									? typeName(line.productType, language)
									: t("receipt.noType")}
						</span>
					</button>
					{line.productType && line.product ? (
						<span className="text-xs text-muted-foreground">
							{typeName(line.productType, language)}
						</span>
					) : null}
					{line.matchSource !== "none" ? (
						<span
							data-testid="match-source"
							data-source={line.matchSource}
							className="text-[11px] text-muted-foreground italic"
						>
							{line.matchSource === "shopper"
								? t("receipt.byYou")
								: t("receipt.byClaude")}
						</span>
					) : null}
				</div>
			) : null}
			{editable && mode === "view" ? (
				<button
					type="button"
					data-testid="line-edit"
					onClick={() => setMode("edit")}
					className="self-start text-xs font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground"
				>
					{t("receipt.edit")}
				</button>
			) : null}
			{mode === "edit" ? (
				<LineEditor
					line={line}
					items={items}
					busy={write.isPending}
					onCancel={() => setMode("view")}
					onSave={save}
					onDelete={() =>
						write.mutate(() => deleteLine({ data: { lineId: line.id } }))
					}
				/>
			) : null}
			{mode === "type" ? (
				<TypePicker
					line={line}
					candidates={receipt.candidates[line.id] ?? []}
					country={typeCountry}
					busy={write.isPending}
					onPick={pick}
					onClose={() => setMode("view")}
				/>
			) : null}
			{write.isError ? (
				<p role="alert" className="text-xs text-destructive">
					{t("receipt.error", { message: write.error.message })}
				</p>
			) : null}
		</li>
	);
}

function Totals({
	receipt,
	country,
	language,
}: {
	receipt: ReceiptView;
	country: CountryCode;
	language: Language;
}) {
	const { t } = useLanguage();
	const diff = receipt.totalDifferenceMinor;
	return (
		<section className="flex flex-col gap-2">
			<div className="flex items-baseline justify-between">
				<span className="font-display text-lg font-bold uppercase">
					{t("receipt.total")}
				</span>
				<span
					data-testid="receipt-total"
					className="figures text-2xl font-bold"
				>
					{receipt.totalMinor === null
						? "-"
						: amount(receipt.totalMinor, country, language)}
				</span>
			</div>
			{diff !== null && diff !== 0 && receipt.totalMinor !== null ? (
				<output
					data-testid="total-difference"
					className="flex flex-col gap-0.5 rounded-md bg-promo px-3 py-2 text-white"
				>
					<span className="figures font-bold">
						{t("receipt.difference", {
							amount: amount(Math.abs(diff), country, language),
						})}
					</span>
					<span className="text-xs">
						{t("receipt.linesSum", {
							sum: amount(receipt.totalMinor - diff, country, language),
						})}
						. {t("receipt.differenceLead")}
					</span>
				</output>
			) : null}
		</section>
	);
}

/** What still stops the Receipt from being confirmed, and Confirm. */
function ConfirmBar({ receipt }: { receipt: ReceiptView }) {
	const { t } = useLanguage();
	const queryClient = useQueryClient();
	const confirm = useMutation({
		mutationFn: () => confirmReceipt({ data: { receiptId: receipt.id } }),
		onSettled: async () => {
			await queryClient.invalidateQueries({ queryKey: receiptKeys.all });
			await queryClient.invalidateQueries({ queryKey: dueKeys.all });
		},
	});
	const needs = [
		receipt.store ? null : t("receipt.needsStore"),
		receipt.purchasedAt ? null : t("receipt.needsDate"),
		receipt.lines.some((l) => l.kind === "item" && !l.productType)
			? t("receipt.needsTypes")
			: null,
	].filter((n): n is string => n !== null);

	return (
		<div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0">
			{needs.length > 0 ? (
				<p
					data-testid="confirm-needs"
					className="text-xs text-muted-foreground"
				>
					{t("receipt.needs")} {needs.join(", ")}.
				</p>
			) : null}
			{confirm.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{t("receipt.error", { message: confirm.error.message })}
				</p>
			) : null}
			<Button
				size="lg"
				data-testid="confirm-receipt"
				className="h-12 text-base"
				disabled={needs.length > 0 || confirm.isPending}
				onClick={() => confirm.mutate()}
			>
				{t("receipt.confirm")}
			</Button>
		</div>
	);
}
