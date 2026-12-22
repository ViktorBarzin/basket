import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { type ChangeEvent, useEffect, useRef, useState } from "react";

import { AppShell } from "#/components/app-shell";
import { receiptQuery, UUID } from "#/components/receipts/queries";
import { Slip } from "#/components/receipts/receipt-bits";
import { Button } from "#/components/ui/button";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { receiptKeys } from "#/lib/query-keys";
import { takesTiles } from "#/lib/receipt-status";
import {
	createReceipt,
	MAX_TILES,
	nextTilePosition,
	planPositions,
	sendInOrder,
	submitReceipt,
	type TileState,
	UploadError,
	uploadTile,
} from "#/lib/receipt-upload";
import { cutPhoto } from "#/lib/tiles";
import { cn } from "#/lib/utils";

interface NewSearch {
	/** Add photos to this Receipt instead of starting a new one. */
	receipt?: string;
}

interface Tile {
	position: number;
	preview: string;
	state: TileState;
}

/**
 * Take or choose photos of one Receipt (receipt.photo-upload, research R1).
 * Each photo is cut into tiles in the browser and each tile is uploaded in
 * paper order with its progress; "Read" queues the read. A failed part can
 * be sent again or removed. Photos of a Receipt already sent link to it
 * (receipt.no-duplicates).
 */
export const Route = createFileRoute("/receipts/new")({
	validateSearch: (search: Record<string, unknown>): NewSearch =>
		typeof search.receipt === "string" && UUID.test(search.receipt)
			? { receipt: search.receipt }
			: {},
	loaderDeps: ({ search }) => ({ receipt: search.receipt }),
	loader: async ({ context, location, deps }) => {
		const status = await memberAccess(location.href);
		if (!deps.receipt) return { status, existing: null };
		const existing = await context.queryClient
			.fetchQuery(receiptQuery(deps.receipt))
			.catch(() => null);
		return {
			status,
			existing:
				existing && takesTiles(existing.status)
					? {
							id: existing.id,
							tiles: existing.tiles.length,
							next: nextTilePosition(existing.tiles.map((t) => t.position)),
						}
					: null,
		};
	},
	component: NewReceiptPage,
});

function NewReceiptPage() {
	const { status, existing } = Route.useLoaderData();
	const { t } = useLanguage();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const receiptId = useRef<string | null>(existing?.id ?? null);
	const nextPosition = useRef(existing?.next ?? 0);
	/** Each part's JPEG until it is stored, so a failed part can be sent again. */
	const blobs = useRef(new Map<number, Blob>());
	const [tiles, setTiles] = useState<Tile[]>([]);
	const [cutting, setCutting] = useState(false);
	const [sending, setSending] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [samePhoto, setSamePhoto] = useState<string | null>(null);
	const previews = useRef<string[]>([]);

	useEffect(
		() => () => {
			for (const url of previews.current) URL.revokeObjectURL(url);
		},
		[],
	);

	const mark = (position: number, state: TileState) => {
		if (state === "done") blobs.current.delete(position);
		setTiles((all) =>
			all.map((tile) =>
				tile.position === position ? { ...tile, state } : tile,
			),
		);
	};

	function uploadError(err: unknown): string {
		return err instanceof UploadError && err.status === 413
			? t("new.tooBig")
			: t("new.failed", {
					message: err instanceof Error ? err.message : String(err),
				});
	}

	async function addPhotos(event: ChangeEvent<HTMLInputElement>) {
		const files = Array.from(event.target.files ?? []);
		event.target.value = "";
		if (files.length === 0) return;
		setError(null);
		setSamePhoto(null);
		try {
			const id = receiptId.current ?? (await createReceipt());
			receiptId.current = id;
			for (const file of files) {
				setCutting(true);
				const parts = await cutPhoto(file);
				setCutting(false);
				const positions = planPositions(nextPosition.current, parts.length);
				if (positions === null) {
					setError(t("new.tooMany", { max: String(MAX_TILES) }));
					return;
				}
				nextPosition.current += parts.length;
				const planned = positions.flatMap((position, i) => {
					const blob = parts[i];
					if (!blob) return [];
					const preview = URL.createObjectURL(blob);
					previews.current.push(preview);
					blobs.current.set(position, blob);
					return [{ blob, position, preview }];
				});
				setTiles((all) => [
					...all,
					...planned.map((p) => ({
						position: p.position,
						preview: p.preview,
						state: "uploading" as const,
					})),
				]);
				const failure = await sendInOrder(
					planned,
					(part) => uploadTile(id, part.position, part.blob),
					mark,
				);
				if (failure) throw failure;
			}
		} catch (err) {
			setError(uploadError(err));
		} finally {
			setCutting(false);
		}
	}

	async function retryFailed() {
		const id = receiptId.current;
		if (!id) return;
		const parts = tiles.flatMap((tile) => {
			const blob = blobs.current.get(tile.position);
			return tile.state === "error" && blob
				? [{ position: tile.position, blob }]
				: [];
		});
		setError(null);
		for (const part of parts) mark(part.position, "uploading");
		const failure = await sendInOrder(
			parts,
			(part) => uploadTile(id, part.position, part.blob),
			mark,
		);
		if (failure) setError(uploadError(failure));
	}

	/**
	 * Leaves a failed part out; the Shopper can add that photo again. Removed
	 * parts at the end give their positions back, so paper order holds.
	 */
	function removeTile(position: number) {
		blobs.current.delete(position);
		const left = tiles.filter((tile) => tile.position !== position);
		nextPosition.current = Math.max(
			existing?.next ?? 0,
			nextTilePosition(left.map((tile) => tile.position)),
		);
		setTiles(left);
	}

	async function read() {
		const id = receiptId.current;
		if (!id) return;
		setSending(true);
		setError(null);
		try {
			const outcome = await submitReceipt(id);
			if (outcome.status === "same_photo") {
				setSamePhoto(outcome.receiptId);
				return;
			}
			await queryClient.invalidateQueries({ queryKey: receiptKeys.all });
			await navigate({
				to: "/receipts/$receiptId",
				params: { receiptId: id },
			});
		} catch (err) {
			setError(
				t("new.failed", {
					message: err instanceof Error ? err.message : String(err),
				}),
			);
		} finally {
			setSending(false);
		}
	}

	const done = tiles.filter((tile) => tile.state === "done").length;
	const uploading = tiles.some((tile) => tile.state === "uploading");
	const failed = tiles.some((tile) => tile.state === "error");
	const canRead =
		(done > 0 || (existing?.tiles ?? 0) > 0) &&
		!uploading &&
		!failed &&
		!cutting &&
		!sending;

	return (
		<AppShell status={status}>
			<Link
				to="/receipts"
				className="self-start text-sm text-muted-foreground hover:text-foreground"
			>
				&larr; {t("receipt.back")}
			</Link>
			<header className="flex flex-col gap-2">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("new.title")}
				</h1>
				<p className="text-sm text-muted-foreground">
					{existing ? t("new.again") : t("new.lead")}
				</p>
			</header>

			<div className="grid grid-cols-2 gap-2">
				<PhotoButton
					testId="photo-camera"
					capture
					label={tiles.length > 0 ? t("new.morePhotos") : t("new.take")}
					primary
					disabled={cutting || sending}
					onChange={addPhotos}
				/>
				<PhotoButton
					testId="photo-choose"
					label={t("new.choose")}
					disabled={cutting || sending}
					onChange={addPhotos}
				/>
			</div>

			{error ? (
				<p role="alert" className="text-sm font-medium text-destructive">
					{error}
				</p>
			) : null}

			{failed && !uploading ? (
				<Button
					variant="outline"
					data-testid="retry-tiles"
					className="self-start"
					disabled={cutting || sending}
					onClick={() => void retryFailed()}
				>
					{t("new.retry")}
				</Button>
			) : null}

			{samePhoto ? (
				<div
					role="alert"
					data-testid="same-photo"
					className="flex flex-col gap-2 rounded-lg border-2 border-foreground bg-tag px-4 py-3 text-tag-foreground"
				>
					<p className="font-medium">{t("new.samePhoto")}</p>
					<Link
						to="/receipts/$receiptId"
						params={{ receiptId: samePhoto }}
						className="self-start font-semibold underline underline-offset-4"
					>
						{t("new.openEarlier")}
					</Link>
				</div>
			) : null}

			{tiles.length > 0 || cutting ? (
				<Slip className="flex flex-col gap-3">
					<p
						data-testid="upload-progress"
						aria-live="polite"
						className="figures text-sm"
					>
						{cutting
							? t("new.cutting")
							: t("new.tiles", {
									done: String(done),
									total: String(tiles.length),
								})}
					</p>
					<div
						className="h-1.5 overflow-hidden rounded-full bg-muted"
						aria-hidden="true"
					>
						<div
							className="h-full bg-foreground transition-[width] duration-300"
							style={{
								width: `${tiles.length ? (done / tiles.length) * 100 : 0}%`,
							}}
						/>
					</div>
					<ol className="mx-auto flex w-full max-w-60 flex-col">
						{tiles.map((tile) => (
							<li
								key={tile.position}
								data-testid="tile"
								data-state={tile.state}
								className={cn(
									"relative -mt-[6%] first:mt-0",
									tile.state === "uploading" && "scanning",
								)}
							>
								<img
									src={tile.preview}
									alt={t("receipt.photoPart", {
										n: String(tile.position + 1),
									})}
									className={cn(
										"block w-full border border-foreground/10 transition-opacity",
										tile.state === "done" ? "opacity-100" : "opacity-60",
										tile.state === "error" && "outline-2 outline-destructive",
									)}
								/>
								{tile.state === "error" && !uploading ? (
									<button
										type="button"
										data-testid="remove-tile"
										onClick={() => removeTile(tile.position)}
										className="absolute top-2 right-2 rounded-md border-2 border-foreground bg-background px-2 py-1 text-xs font-semibold hover:bg-muted"
									>
										{t("new.removeTile")}
									</button>
								) : null}
							</li>
						))}
					</ol>
				</Slip>
			) : null}

			<Button
				size="lg"
				data-testid="read-receipt"
				className="h-12 text-base"
				disabled={!canRead}
				onClick={() => void read()}
			>
				{sending ? t("new.reading") : t("new.read")}
			</Button>
		</AppShell>
	);
}

function PhotoButton({
	testId,
	label,
	capture = false,
	primary = false,
	disabled,
	onChange,
}: {
	testId: string;
	label: string;
	capture?: boolean;
	primary?: boolean;
	disabled: boolean;
	onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
	return (
		<label
			className={cn(
				"relative flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 px-3 py-4 text-center text-sm font-semibold transition-colors focus-within:ring-[3px] focus-within:ring-ring/50",
				primary
					? "border-foreground bg-foreground text-background hover:bg-foreground/90"
					: "border-dashed border-foreground/40 bg-paper hover:border-foreground",
				disabled && "pointer-events-none opacity-50",
			)}
		>
			<svg
				aria-hidden="true"
				viewBox="0 0 24 24"
				className="size-7"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinejoin="round"
			>
				{capture ? (
					<>
						<path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
						<circle cx="12" cy="13" r="3.5" />
					</>
				) : (
					<>
						<rect x="3" y="4" width="18" height="16" rx="2" />
						<circle cx="9" cy="10" r="1.8" />
						<path d="m21 16-5-5-9 9" />
					</>
				)}
			</svg>
			{label}
			<input
				data-testid={testId}
				type="file"
				accept="image/*"
				capture={capture ? "environment" : undefined}
				multiple={!capture}
				disabled={disabled}
				onChange={(event) => void onChange(event)}
				className="sr-only"
			/>
		</label>
	);
}
