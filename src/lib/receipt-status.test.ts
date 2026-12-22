/** The Receipt's status moves (data-model.md `receipt.status`). */
import { describe, expect, test } from "bun:test";

import {
	nextStatus,
	type ReceiptEvent,
	type ReceiptStatus,
} from "./receipt-status";

describe("receipt status", () => {
	test("each allowed move passes", () => {
		const moves: [ReceiptStatus, ReceiptEvent, ReceiptStatus][] = [
			["uploading", "submit", "reading"],
			["reading", "readOk", "read"],
			["reading", "readUnreadable", "unreadable"],
			["reading", "readFailed", "failed"],
			["read", "confirm", "confirmed"],
			["read", "confirmDuplicate", "duplicate"],
			["unreadable", "submit", "reading"],
			["unreadable", "confirm", "confirmed"],
			["unreadable", "confirmDuplicate", "duplicate"],
			["failed", "submit", "reading"],
			["confirmed", "edit", "confirmed"],
			["read", "edit", "read"],
			["unreadable", "edit", "unreadable"],
		];
		for (const [from, event, to] of moves)
			expect(nextStatus(from, event)).toBe(to);
	});

	test("each other move is refused", () => {
		expect(nextStatus("confirmed", "submit")).toBeNull();
		expect(nextStatus("confirmed", "readOk")).toBeNull();
		expect(nextStatus("duplicate", "edit")).toBeNull();
		expect(nextStatus("uploading", "confirm")).toBeNull();
		expect(nextStatus("reading", "edit")).toBeNull();
		expect(nextStatus("read", "submit")).toBeNull();
	});
});
