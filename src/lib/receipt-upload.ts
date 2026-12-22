/**
 * The browser side of the `/api/receipts` routes (contracts/ui.md "/api
 * routes"): raw JPEG bodies cannot go through server functions. Same-origin
 * fetches send the Origin header the CSRF check wants. Client-safe.
 */

export class UploadError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "UploadError";
	}
}

interface ErrorBody {
	error?: { code?: string; message?: string };
	receiptId?: string;
}

async function errorOf(res: Response): Promise<UploadError> {
	let body: ErrorBody = {};
	try {
		body = (await res.json()) as ErrorBody;
	} catch {
		// Not JSON: keep the status alone.
	}
	return new UploadError(
		res.status,
		body.error?.code ?? "error",
		body.error?.message ?? `HTTP ${res.status}`,
	);
}

export async function createReceipt(): Promise<string> {
	const res = await fetch("/api/receipts", { method: "POST" });
	if (res.status !== 201) throw await errorOf(res);
	const body = (await res.json()) as { receiptId: string };
	return body.receiptId;
}

export async function uploadTile(
	receiptId: string,
	position: number,
	tile: Blob,
): Promise<void> {
	const res = await fetch(`/api/receipts/${receiptId}/tiles`, {
		method: "POST",
		headers: {
			"content-type": "image/jpeg",
			"x-tile-position": String(position),
		},
		body: tile,
	});
	if (res.status !== 201) throw await errorOf(res);
}

export type SubmitOutcome =
	| { status: "reading" }
	| { status: "same_photo"; receiptId: string };

export async function submitReceipt(receiptId: string): Promise<SubmitOutcome> {
	const res = await fetch(`/api/receipts/${receiptId}/submit`, {
		method: "POST",
	});
	if (res.status === 202) return { status: "reading" };
	if (res.status === 409) {
		const body = (await res.clone().json()) as ErrorBody;
		if (body.error?.code === "same_photo" && body.receiptId)
			return { status: "same_photo", receiptId: body.receiptId };
	}
	throw await errorOf(res);
}

export type TileState = "uploading" | "done" | "error";

/** Tile positions run 0 to MAX_TILES - 1; a long Receipt in several photos still fits. */
export const MAX_TILES = 40;

/**
 * The positions for a photo's `count` parts from `next` on, or null when
 * they would pass MAX_TILES, so the page says so before any upload.
 */
export function planPositions(next: number, count: number): number[] | null {
	if (next + count > MAX_TILES) return null;
	return Array.from({ length: count }, (_, i) => next + i);
}

/** The position after the highest stored tile, so resuming never writes over one. */
export function nextTilePosition(positions: readonly number[]): number {
	return positions.reduce((next, p) => Math.max(next, p + 1), 0);
}

/**
 * Sends tiles one at a time in paper order and marks each. At the first
 * failure it stops and marks that tile and every one after it failed, so
 * none stays uploading and the Shopper can send them again. Returns the
 * failure, or null when every tile was sent.
 */
export async function sendInOrder<T extends { position: number }>(
	parts: readonly T[],
	send: (part: T) => Promise<void>,
	mark: (position: number, state: TileState) => void,
): Promise<Error | null> {
	for (const [i, part] of parts.entries()) {
		try {
			await send(part);
			mark(part.position, "done");
		} catch (err) {
			for (const rest of parts.slice(i)) mark(rest.position, "error");
			return err instanceof Error ? err : new Error(String(err));
		}
	}
	return null;
}
