import { describe, expect, test } from "bun:test";

import { MAX_EDGE, OVERLAP, TALL_RATIO, tilePlan } from "./tiles";

describe("tilePlan", () => {
	test("receipt.photo-upload: a photo taller than 1.5 times its width is cut into tiles with 10% overlap", () => {
		const tiles = tilePlan(1000, 4000);
		expect(tiles.length).toBeGreaterThan(1);
		// Each tile covers the full width, top to bottom in paper order.
		for (const t of tiles) {
			expect(t.sx).toBe(0);
			expect(t.sw).toBe(1000);
			expect(t.sh).toBeLessThanOrEqual(1000 * TALL_RATIO);
		}
		expect(tiles[0]?.sy).toBe(0);
		const last = tiles[tiles.length - 1];
		expect((last?.sy ?? 0) + (last?.sh ?? 0)).toBe(4000);
		// Neighbours overlap by at least 10% of a tile's height.
		for (let i = 1; i < tiles.length; i++) {
			const prev = tiles[i - 1];
			const cur = tiles[i];
			if (!prev || !cur) throw new Error("missing tile");
			const overlap = prev.sy + prev.sh - cur.sy;
			expect(overlap).toBeGreaterThanOrEqual(Math.floor(prev.sh * OVERLAP));
			expect(cur.sy).toBeGreaterThan(prev.sy);
		}
	});

	test("receipt.photo-upload: a short photo is one tile", () => {
		expect(tilePlan(1200, 1600)).toEqual([
			{ sx: 0, sy: 0, sw: 1200, sh: 1600, width: 1176, height: 1568 },
		]);
		expect(tilePlan(800, 600)).toEqual([
			{ sx: 0, sy: 0, sw: 800, sh: 600, width: 800, height: 600 },
		]);
	});

	test("receipt.photo-upload: no tile's long edge passes 1568 px", () => {
		for (const [w, h] of [
			[3024, 4032],
			[4032, 3024],
			[3000, 12000],
			[900, 9000],
			[100, 160],
		] as const) {
			for (const t of tilePlan(w, h)) {
				expect(Math.max(t.width, t.height)).toBeLessThanOrEqual(MAX_EDGE);
				expect(t.width).toBeGreaterThan(0);
				expect(t.height).toBeGreaterThan(0);
			}
		}
	});

	test("a photo with no size gives no tiles", () => {
		expect(tilePlan(0, 100)).toEqual([]);
	});
});
