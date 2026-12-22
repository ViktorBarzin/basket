import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { addDays } from "#/lib/dates";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture, type ExploreFixture } from "#/test/explore-data";
import type { Shopper } from "../agent/shopper.server";
import { typeDetail } from "./history.server";

let database: SeededDatabase;
let fixture: ExploreFixture;
const shopper: Shopper = {
	sub: "history-shopper",
	username: "history@example.com",
	via: "session",
	linked: false,
	ownData: true,
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("explore_history_test");
	fixture = await buildExploreFixture(database.db);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await database?.drop();
});

describe.skipIf(!testAdminUrl)("the Product type page", () => {
	test("explore.product-type-page: Products across Chains are listed by unit price, with out-of-band Products apart", async () => {
		const detail = await typeDetail(database.db, shopper, {
			slug: "butter-250g",
			country: "GB",
			days: 90,
		});
		expect(detail?.category.slug).toBe("dairy-eggs");
		expect(detail?.rows.map((r) => [r.chainName, r.unitPriceMinor])).toEqual([
			["Aldi", 796],
			["Lidl", 820],
			["Tesco", 900],
			["Asda", 920],
		]);
		expect(detail?.outsideBand.map((r) => r.productName)).toEqual([
			"Tesco Block Butter 1kg",
		]);
		expect(
			await typeDetail(database.db, shopper, {
				slug: "no-such",
				country: "GB",
				days: 90,
			}),
		).toBeNull();
	});

	test("explore.product-type-page: history gives each Chain's lowest in-band unit price per day, flagging stale days", async () => {
		const detail = await typeDetail(database.db, shopper, {
			slug: "butter-250g",
			country: "GB",
			days: 90,
		});
		const tesco = detail?.history.find((h) => h.chain === "gb-tesco");
		// 20 days of the 250 g pack; the promo ran from 10 to 5 days ago.
		expect(tesco?.points).toHaveLength(21);
		const promoDay = tesco?.points.find(
			(p) => p.day === addDays(fixture.gbToday, -7),
		);
		expect(promoDay?.unitPriceMinor).toBe(840);
		expect(tesco?.points.at(-1)).toMatchObject({
			day: fixture.gbToday,
			unitPriceMinor: 900,
			stale: false,
		});
		const sains = detail?.history.find((h) => h.chain === "gb-sainsburys");
		expect(sains?.points.at(-1)?.stale).toBe(true);
		expect(sains?.points[0]?.stale).toBe(false);
	});
});
