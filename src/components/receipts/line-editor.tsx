import { useQuery } from "@tanstack/react-query";
import {
	Button,
	cn,
	Input,
	NativeSelect,
	NativeSelectOption,
} from "@viktorbarzin/ui";
import { type FormEvent, useState } from "react";
import { Segmented } from "#/components/segmented";
import type { CountryCode } from "#/lib/format";
import { typeName, useLanguage } from "#/lib/i18n";
import { minorText, parseMinor } from "#/lib/money-input";
import { typeKeys } from "#/lib/query-keys";
import { searchTypes } from "#/server/prices.functions";
import type { LineView, ReceiptView } from "./use-receipt-write";

export interface LineInput {
	name: string;
	quantity: number;
	quantityUnit: "piece" | "kg";
	amountMinor: number;
	kind: "item" | "discount" | "deposit";
	adjustsLineId: string | null;
}

/**
 * A line's name, quantity, unit, amount and kind (receipt.shopper-confirms,
 * receipt.discount-lines). Discounts and deposits name the item they
 * belong to. With no `line`, it adds a new one.
 */
export function LineEditor({
	line,
	items,
	busy,
	onSave,
	onCancel,
	onDelete,
}: {
	line: LineView | null;
	/** The item lines a discount or deposit can belong to. */
	items: LineView[];
	busy: boolean;
	onSave: (input: LineInput) => void;
	onCancel: () => void;
	onDelete?: () => void;
}) {
	const { t } = useLanguage();
	const [kind, setKind] = useState<LineInput["kind"]>(line?.kind ?? "item");
	const [problem, setProblem] = useState<string | null>(null);

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const name = String(form.get("name") ?? "").trim();
		const quantity = Number(
			String(form.get("quantity") ?? "").replace(",", "."),
		);
		const amountMinor = parseMinor(String(form.get("amount") ?? ""));
		if (name === "" || !(quantity > 0) || amountMinor === null) {
			setProblem(
				`${t("receipt.name")}, ${t("receipt.quantity")}, ${t("receipt.amount")}`,
			);
			return;
		}
		const adjusts = String(form.get("adjusts") ?? "");
		onSave({
			name,
			quantity,
			quantityUnit: form.get("unit") === "kg" ? "kg" : "piece",
			amountMinor,
			kind,
			adjustsLineId: kind === "item" || adjusts === "" ? null : adjusts,
		});
	}

	return (
		<form
			data-testid="line-editor"
			onSubmit={submit}
			className="flex flex-col gap-3 rounded-md border-2 border-foreground bg-background p-3"
		>
			<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
				{t("receipt.name")}
				<Input
					name="name"
					data-testid="line-name"
					defaultValue={line?.name ?? ""}
					maxLength={200}
					required
					className="font-mono uppercase"
				/>
			</label>
			<div className="grid grid-cols-[1fr_auto_1fr] gap-2">
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("receipt.quantity")}
					<Input
						name="quantity"
						data-testid="line-quantity"
						inputMode="decimal"
						defaultValue={line ? String(line.quantity) : "1"}
						className="tabular-nums"
					/>
				</label>
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("receipt.unit")}
					<NativeSelect
						name="unit"
						defaultValue={line?.quantityUnit ?? "piece"}
						className="w-full"
					>
						<NativeSelectOption value="piece">
							{t("receipt.unit.piece")}
						</NativeSelectOption>
						<NativeSelectOption value="kg">
							{t("receipt.unit.kg")}
						</NativeSelectOption>
					</NativeSelect>
				</label>
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("receipt.amount")}
					<Input
						name="amount"
						data-testid="line-amount"
						inputMode="decimal"
						defaultValue={line ? minorText(line.amountMinor) : ""}
						className="tabular-nums text-right"
					/>
				</label>
			</div>
			<div className="flex flex-col gap-1">
				<span className="mb-1 text-xs font-semibold text-muted-foreground">
					{t("receipt.kind")}
				</span>
				<Segmented
					label={t("receipt.kind")}
					size="default"
					value={kind}
					options={(["item", "discount", "deposit"] as const).map((k) => ({
						value: k,
						label: t(`receipt.kind.${k}`),
					}))}
					onChange={setKind}
					className="grid w-full grid-cols-3 gap-1"
				/>
			</div>
			{kind !== "item" ? (
				<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
					{t("receipt.adjusts")}
					<NativeSelect
						name="adjusts"
						defaultValue={line?.adjustsLineId ?? ""}
						className="w-full"
					>
						<NativeSelectOption value="">
							{t("receipt.adjustsNone")}
						</NativeSelectOption>
						{items
							.filter((i) => i.id !== line?.id)
							.map((i) => (
								<NativeSelectOption key={i.id} value={i.id}>
									{i.name}
								</NativeSelectOption>
							))}
					</NativeSelect>
				</label>
			) : null}
			{problem ? (
				<p role="alert" className="text-sm text-destructive">
					{problem}
				</p>
			) : null}
			<div className="flex flex-wrap items-center gap-2">
				<Button type="submit" data-testid="line-save" disabled={busy}>
					{t("receipt.save")}
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					{t("receipt.cancel")}
				</Button>
				{onDelete ? (
					<Button
						type="button"
						variant="ghost"
						data-testid="line-delete"
						className="ml-auto text-destructive hover:text-destructive"
						disabled={busy}
						onClick={onDelete}
					>
						{t("receipt.delete")}
					</Button>
				) : null}
			</div>
		</form>
	);
}

export type TypeChoice = { productId: string } | { productTypeId: string };

/**
 * The Product or Product type a line is (match.shopper-corrects): the
 * line's candidate Products of the Chain first, then any Product type of
 * the Country by name.
 */
export function TypePicker({
	line,
	candidates,
	country,
	busy,
	onPick,
	onClose,
}: {
	line: LineView;
	candidates: ReceiptView["candidates"][string];
	country: CountryCode;
	busy: boolean;
	onPick: (choice: TypeChoice) => void;
	onClose: () => void;
}) {
	const { language, t } = useLanguage();
	const [q, setQ] = useState("");
	const query = q.trim();
	const types = useQuery({
		queryKey: typeKeys.search(country, query),
		queryFn: () => searchTypes({ data: { country, q: query } }),
		placeholderData: (previous) => previous,
	});
	const option =
		"flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2.5 text-left text-sm transition-colors hover:border-foreground disabled:opacity-50";

	return (
		<div
			data-testid="type-picker"
			className="flex flex-col gap-3 rounded-md border-2 border-foreground bg-background p-3"
		>
			{candidates && candidates.length > 0 ? (
				<section className="flex flex-col gap-1.5">
					<h4 className="text-xs font-semibold text-muted-foreground uppercase">
						{t("receipt.candidates")}
					</h4>
					{candidates.map((c) => (
						<button
							key={c.id}
							type="button"
							data-testid="product-option"
							disabled={busy}
							aria-pressed={line.product?.id === c.id}
							onClick={() => onPick({ productId: c.id })}
							className={cn(
								option,
								line.product?.id === c.id && "border-foreground bg-tag/40",
							)}
						>
							<span className="min-w-0">{c.name}</span>
							{c.amountMatch ? (
								<span className="shrink-0 rounded-sm bg-tag px-1 text-[11px] font-bold text-tag-foreground">
									=
								</span>
							) : null}
						</button>
					))}
				</section>
			) : null}
			<section className="flex flex-col gap-1.5">
				<h4 className="text-xs font-semibold text-muted-foreground uppercase">
					{candidates && candidates.length > 0
						? t("receipt.otherTypes")
						: t("receipt.type")}
				</h4>
				<label className="block">
					<span className="sr-only">{t("receipt.searchTypes")}</span>
					<Input
						type="search"
						data-testid="type-search"
						value={q}
						placeholder={t("receipt.searchTypes")}
						onChange={(e) => setQ(e.target.value)}
					/>
				</label>
				<ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
					{types.data?.map((type) => {
						const current =
							line.product === null && line.productType?.id === type.id;
						return (
							<li key={type.id}>
								<button
									type="button"
									data-testid="type-option"
									disabled={busy}
									aria-pressed={current}
									onClick={() => onPick({ productTypeId: type.id })}
									className={cn(
										option,
										current && "border-foreground bg-tag/40",
									)}
								>
									{typeName(type, language)}
								</button>
							</li>
						);
					})}
				</ul>
			</section>
			<Button
				type="button"
				variant="ghost"
				className="self-start"
				onClick={onClose}
			>
				{t("receipt.cancel")}
			</Button>
		</div>
	);
}
