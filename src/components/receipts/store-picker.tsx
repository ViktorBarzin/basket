import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { Button } from "#/components/ui/button";
import { useLanguage } from "#/lib/i18n";
import { cn } from "#/lib/utils";
import { chainsQuery } from "./queries";
import type { ReceiptView } from "./use-receipt-write";

export type StorePick =
	| { storeId: string }
	| { newStore: { chainId: string; name: string; address: string | null } };

const field =
	"h-11 w-full rounded-md border-2 border-foreground/20 bg-background px-2.5 text-base text-foreground focus:border-foreground focus:outline-none";

/**
 * Pick the Receipt's Store or add one (research R3, edge case "a Store
 * Basket does not know yet"): the Stores of the read Chain whose name and
 * address are closest first, then a form prefilled with what was read.
 */
export function StorePicker({
	receipt,
	busy,
	onPick,
	onCancel,
}: {
	receipt: ReceiptView;
	busy: boolean;
	onPick: (pick: StorePick) => void;
	onCancel?: () => void;
}) {
	const { t } = useLanguage();
	const [adding, setAdding] = useState(receipt.storeCandidates.length === 0);
	const chains = useQuery({ ...chainsQuery(), enabled: adding });
	const read = receipt.readStore;

	function add(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const chainId = String(form.get("chain") ?? "");
		const name = String(form.get("name") ?? "").trim();
		const address = String(form.get("address") ?? "").trim();
		if (!chainId || !name) return;
		onPick({ newStore: { chainId, name, address: address || null } });
	}

	return (
		<div data-testid="store-picker" className="flex flex-col gap-3">
			{read && (read.name || read.address) ? (
				<p className="text-xs text-muted-foreground">
					{t("receipt.readAs")}:{" "}
					<span className="font-figures text-foreground">
						{[read.chain, read.name, read.address].filter(Boolean).join(", ")}
					</span>
				</p>
			) : null}
			{receipt.storeCandidates.length > 0 ? (
				<ul className="flex flex-col gap-1.5">
					{receipt.storeCandidates.map((s) => (
						<li key={s.id}>
							<button
								type="button"
								data-testid="store-candidate"
								disabled={busy}
								onClick={() => onPick({ storeId: s.id })}
								className="flex w-full flex-col items-start rounded-md border px-3 py-2.5 text-left transition-colors hover:border-foreground disabled:opacity-50"
							>
								<span className="text-sm font-medium">{s.name}</span>
								<span className="text-xs text-muted-foreground">
									{[s.address, s.city].filter(Boolean).join(", ")}
								</span>
							</button>
						</li>
					))}
				</ul>
			) : null}
			{adding ? (
				<form
					data-testid="add-store"
					onSubmit={add}
					className="flex flex-col gap-2.5 rounded-md border-2 border-dashed border-foreground/40 p-3"
				>
					<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
						{t("receipt.chain")}
						<select
							name="chain"
							required
							defaultValue={receipt.chain?.id ?? ""}
							key={chains.data ? "loaded" : "loading"}
							className={field}
						>
							<option value="" disabled>
								{t("receipt.chain")}
							</option>
							{chains.data?.map((c) => (
								<option key={c.id} value={c.id}>
									{c.name} ({c.countryCode})
								</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
						{t("receipt.storeName")}
						<input
							name="name"
							data-testid="store-name"
							required
							maxLength={120}
							defaultValue={read?.name ?? ""}
							className={field}
						/>
					</label>
					<label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
						{t("receipt.address")}
						<input
							name="address"
							maxLength={300}
							defaultValue={read?.address ?? ""}
							className={field}
						/>
					</label>
					<div className="flex gap-2">
						<Button type="submit" data-testid="save-store" disabled={busy}>
							{t("receipt.addStore")}
						</Button>
						{receipt.storeCandidates.length > 0 ? (
							<Button
								type="button"
								variant="ghost"
								onClick={() => setAdding(false)}
							>
								{t("receipt.cancel")}
							</Button>
						) : null}
					</div>
				</form>
			) : (
				<button
					type="button"
					onClick={() => setAdding(true)}
					className={cn(
						"self-start text-sm font-semibold underline underline-offset-4",
					)}
				>
					+ {t("receipt.addStore")}
				</button>
			)}
			{onCancel ? (
				<Button
					type="button"
					variant="ghost"
					className="self-start"
					onClick={onCancel}
				>
					{t("receipt.cancel")}
				</Button>
			) : null}
		</div>
	);
}
