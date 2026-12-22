/**
 * The browser's tile upload order (receipt.photo-upload, research R1):
 * resuming a Receipt never writes over a stored tile, and a failed tile
 * leaves no tile stuck as uploading.
 */
import { describe, expect, test } from "bun:test";

import {
	MAX_TILES,
	nextTilePosition,
	planPositions,
	sendInOrder,
	type TileState,
} from "./receipt-upload";

describe("nextTilePosition", () => {
	test("receipt.photo-upload: resuming starts after the highest stored tile, not at the tile count", () => {
		expect(nextTilePosition([])).toBe(0);
		expect(nextTilePosition([0, 1, 2])).toBe(3);
		expect(nextTilePosition([0, 1, 3])).toBe(4);
	});
});

describe("planPositions", () => {
	test("receipt.photo-upload: a photo's parts take the next positions while they fit under MAX_TILES", () => {
		expect(planPositions(0, 3)).toEqual([0, 1, 2]);
		expect(planPositions(MAX_TILES - 2, 2)).toEqual([
			MAX_TILES - 2,
			MAX_TILES - 1,
		]);
	});

	test("receipt.photo-upload: a photo whose parts would pass MAX_TILES is refused before any upload", () => {
		expect(planPositions(MAX_TILES - 2, 3)).toBeNull();
		expect(planPositions(MAX_TILES, 1)).toBeNull();
	});
});

describe("sendInOrder", () => {
	const parts = [0, 1, 2, 3].map((position) => ({
		position,
		blob: new Blob([String(position)]),
	}));

	test("receipt.photo-upload: every tile is sent in paper order and marked done", async () => {
		const order: number[] = [];
		const states = new Map<number, TileState>();
		const failure = await sendInOrder(
			parts,
			async (p) => {
				order.push(p.position);
			},
			(position, state) => states.set(position, state),
		);
		expect(failure).toBeNull();
		expect(order).toEqual([0, 1, 2, 3]);
		expect([...states.values()]).toEqual(["done", "done", "done", "done"]);
	});

	test("receipt.photo-upload: a failed tile and the tiles after it are marked failed, so none stays uploading", async () => {
		const states = new Map<number, TileState>();
		const failure = await sendInOrder(
			parts,
			async (p) => {
				if (p.position === 1) throw new Error("network");
			},
			(position, state) => states.set(position, state),
		);
		expect(failure).toBeInstanceOf(Error);
		expect(Object.fromEntries(states)).toEqual({
			0: "done",
			1: "error",
			2: "error",
			3: "error",
		});
	});
});
