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
