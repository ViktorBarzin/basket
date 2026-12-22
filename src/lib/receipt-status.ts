/**
 * The Receipt's status moves (data-model.md `receipt.status`). Pure.
 *
 *   uploading --submit--> reading --read ok--> read --confirm--> confirmed
 *   reading --some parts unreadable--> unreadable --submit--> reading
 *   reading --call failed twice--> failed --submit--> reading
 *   read | unreadable --confirm, same fingerprint--> duplicate
 *   read | unreadable | confirmed --edit--> the same status
 */
export type ReceiptStatus =
	| "uploading"
	| "reading"
	| "read"
	| "unreadable"
	| "failed"
	| "confirmed"
	| "duplicate";

export type ReceiptEvent =
	| "submit"
	| "readOk"
	| "readUnreadable"
	| "readFailed"
	| "confirm"
	| "confirmDuplicate"
	| "edit";

const MOVES: Record<
	ReceiptStatus,
	Partial<Record<ReceiptEvent, ReceiptStatus>>
> = {
	uploading: { submit: "reading" },
	reading: {
		readOk: "read",
		readUnreadable: "unreadable",
		readFailed: "failed",
	},
	read: { confirm: "confirmed", confirmDuplicate: "duplicate", edit: "read" },
	unreadable: {
		submit: "reading",
		confirm: "confirmed",
		confirmDuplicate: "duplicate",
		edit: "unreadable",
	},
	failed: { submit: "reading" },
	confirmed: { edit: "confirmed" },
	duplicate: {},
};

/** The status after `event`, or null when the move is not allowed. */
export function nextStatus(
	from: ReceiptStatus,
	event: ReceiptEvent,
): ReceiptStatus | null {
	return MOVES[from][event] ?? null;
}

/** Tiles may be added while uploading, or for a new photo of an unreadable part. */
export function takesTiles(status: ReceiptStatus): boolean {
	return status === "uploading" || status === "unreadable";
}
