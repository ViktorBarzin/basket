/**
 * The keyset cursor of a `prices` View (research R4 "Paging"): it carries
 * the last row's sort values, so it must fit the View schema's cursor limit
 * for long Bulgarian Store and Product names.
 */
import { describe, expect, test } from "bun:test";

import { ViewSchema } from "#/lib/view";
import { pricesQuery } from "./prices-sql.server";

const today = { GB: "2026-12-21", BG: "2026-12-21" };

describe("prices keyset cursor", () => {
	test("explore.filters: a BG prices View sorted by store and product pages with long Cyrillic names", () => {
		const view = ViewSchema.parse({
			show: "prices",
			countries: ["BG"],
			sort: [
				{ by: "store", dir: "asc" },
				{ by: "product", dir: "asc" },
				{ by: "brand", dir: "asc" },
				{ by: "type", dir: "asc" },
			],
		});
		const longest = "Я".repeat(80);
		const cursor = pricesQuery(view, today).cursorAfter({
			k0: `БИЛА София Младост 1, бул. Ал. Малинов 51 ${longest}`,
			k1: `Прясно мляко Верея 3% 1л ${longest}`,
			k2: longest,
			k3: longest,
			price_id: 123456789,
		});
		expect(cursor.length).toBeGreaterThan(200);
		const next = ViewSchema.safeParse({ ...view, cursor });
		expect(next.success).toBe(true);
		if (!next.success) return;
		expect(() => pricesQuery(next.data, today)).not.toThrow();
	});
});
