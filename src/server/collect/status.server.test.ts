/**
 * The derived Source status, as a pure function and read from Postgres.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { run, source } from "../db/schema.server";
import { sourceIdBySlug } from "../db/seed.server";
import {
	deriveStatus,
	listSourceStatuses,
	type StatusInput,
} from "./status.server";

const TODAY = "2026-12-21";
const daily: StatusInput = {
	enabled: true,
	retiredOn: null,
	transport: "direct",
	kind: "online",
	freshnessDays: 2,
};
const okToday = { forDate: TODAY };

describe("deriveStatus", () => {
	test("fresh.source-status-visible: stopped when disabled or retired, from the retiring day", () => {
		expect(
			deriveStatus({ ...daily, enabled: false }, null, okToday, TODAY),
		).toBe("stopped");
		expect(
			deriveStatus({ ...daily, retiredOn: TODAY }, null, okToday, TODAY),
		).toBe("stopped");
		expect(
			deriveStatus({ ...daily, retiredOn: "2027-08-09" }, null, okToday, TODAY),
		).toBe("ok");
		expect(
			deriveStatus(
				{ ...daily, retiredOn: "2027-08-09" },
				null,
				okToday,
				"2027-08-09",
			),
		).toBe("stopped");
	});

	test("fresh.source-status-visible: no_route with transport none", () => {
		expect(
			deriveStatus({ ...daily, transport: "none" }, null, null, TODAY),
		).toBe("no_route");
	});

	test("fresh.source-status-visible: receipt Sources are always ok", () => {
		expect(
			deriveStatus(
				{ ...daily, kind: "receipt", transport: "none" },
				null,
				null,
				TODAY,
			),
		).toBe("ok");
	});

	test("fresh.source-status-visible: blocked, then failing for failed and empty", () => {
		expect(deriveStatus(daily, { outcome: "blocked" }, okToday, TODAY)).toBe(
			"blocked",
		);
		expect(deriveStatus(daily, { outcome: "failed" }, okToday, TODAY)).toBe(
			"failing",
		);
		expect(deriveStatus(daily, { outcome: "empty" }, okToday, TODAY)).toBe(
			"failing",
		);
	});

	test("fresh.source-status-visible: stale past freshness_days, ok within", () => {
		expect(
			deriveStatus(daily, { outcome: "ok" }, { forDate: "2026-12-19" }, TODAY),
		).toBe("ok");
		expect(
			deriveStatus(daily, { outcome: "ok" }, { forDate: "2026-12-18" }, TODAY),
		).toBe("stale");
		expect(deriveStatus(daily, null, null, TODAY)).toBe("stale");
	});
});

let database: SeededDatabase;
beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("status_test");
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

describe.skipIf(!testAdminUrl)("listSourceStatuses", () => {
	test("fresh.source-status-visible: each Source with its Chain, status, last good run and stop reason", async () => {
		const tesco = await sourceIdBySlug(database.db, "tesco-xapi");
		const goodAt = new Date("2026-12-20T06:10:00Z");
		await database.db.insert(run).values([
			{
				sourceId: tesco,
				coverage: "partial",
				forDate: "2026-12-20",
				outcome: "ok",
				finishedAt: goodAt,
				pricesSeen: 10,
			},
			{
				sourceId: tesco,
				coverage: "partial",
				forDate: "2026-12-21",
				outcome: "blocked",
				finishedAt: new Date("2026-12-21T06:02:00Z"),
				stopStatus: 403,
				stopReason: "http_403",
				requestsByStatus: { "200": 3, "403": 1 },
			},
		]);
		await database.db
			.update(source)
			.set({ enabled: false })
			.where(eq(source.slug, "ebag"));
		const rows = await listSourceStatuses(database.db, {
			now: new Date("2026-12-21T12:00:00Z"),
		});
		const bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
		expect(bySlug["tesco-xapi"]).toMatchObject({
			chain: "Tesco",
			country: "GB",
			status: "blocked",
			active: true,
			lastGoodRunDate: "2026-12-20",
			lastOutcome: "blocked",
			stopReason: "http_403",
			stopStatus: 403,
			lastRequests: { "200": 3, "403": 1 },
		});
		expect(bySlug["tesco-xapi"]?.lastGoodRunAt?.toISOString()).toBe(
			goodAt.toISOString(),
		);
		expect(bySlug["co-op"]).toMatchObject({
			status: "no_route",
			active: false,
		});
		// tmarketonline.bg answered a Cloudflare 403 to its one probe.
		expect(bySlug["tmarket-online"]).toMatchObject({
			status: "no_route",
			active: false,
		});
		expect(bySlug["receipts-gb"]).toMatchObject({
			status: "ok",
			active: false,
		});
		expect(bySlug.ebag).toMatchObject({ status: "stopped", active: false });
		expect(bySlug["asda-algolia"]).toMatchObject({
			status: "stale",
			lastOutcome: null,
		});
		expect(bySlug["kzp-file"]).toMatchObject({ chain: null, country: "BG" });
		expect(
			(await listSourceStatuses(database.db, { country: "BG" })).every(
				(r) => r.country === "BG",
			),
		).toBe(true);
	});
});
