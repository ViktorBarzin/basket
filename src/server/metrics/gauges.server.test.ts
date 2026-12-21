import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Registry } from "prom-client";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { kzpFile, run, source } from "../db/schema.server";
import { sourceIdBySlug } from "../db/seed.server";
import { registerSourceGauges } from "./gauges.server";

let database: SeededDatabase;
beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("gauges_test");
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

describe.skipIf(!testAdminUrl)("source gauges", () => {
	test("fresh.alert-on-stop: after a blocked Run the scrape shows outcome blocked 1 and 0 for the others", async () => {
		const tesco = await sourceIdBySlug(database.db, "tesco-xapi");
		await database.db.insert(run).values([
			{
				sourceId: tesco,
				coverage: "partial",
				forDate: "2026-12-20",
				outcome: "ok",
				finishedAt: new Date("2026-12-20T06:10:00Z"),
				pricesSeen: 4,
			},
			{
				sourceId: tesco,
				coverage: "partial",
				forDate: "2026-12-21",
				outcome: "blocked",
				finishedAt: new Date("2026-12-21T06:01:00Z"),
				stopStatus: 403,
				stopReason: "http_403",
				requestsByStatus: { "200": 2, "403": 1 },
			},
		]);
		await database.db
			.update(source)
			.set({ enabled: false })
			.where(eq(source.slug, "ebag"));
		await database.db.insert(kzpFile).values({
			fileDate: "2026-12-20",
			archiveKey: "kzp/2026-12-20.zip",
			bytes: 21_000_000,
			sha256: "abc",
		});
		const registry = new Registry();
		registerSourceGauges(registry, () => database.db);
		const text = await registry.metrics();
		expect(text).toContain(
			'basket_source_last_run_outcome{source="tesco-xapi",outcome="blocked"} 1',
		);
		for (const other of ["ok", "empty", "failed"])
			expect(text).toContain(
				`basket_source_last_run_outcome{source="tesco-xapi",outcome="${other}"} 0`,
			);
		expect(text).toContain(
			'basket_source_active{source="tesco-xapi",country="GB"} 1',
		);
		expect(text).toContain(
			'basket_source_active{source="ebag",country="BG"} 0',
		);
		expect(text).toContain(
			'basket_source_active{source="co-op",country="GB"} 0',
		);
		expect(text).toContain(
			`basket_source_last_good_run_timestamp_seconds{source="tesco-xapi"} ${Date.parse("2026-12-20T06:10:00Z") / 1000}`,
		);
		expect(text).toContain(
			'basket_source_freshness_seconds{source="tesco-xapi"} 172800',
		);
		expect(text).toContain(
			'basket_source_last_run_requests{source="tesco-xapi",status="403"} 1',
		);
		expect(text).toContain(
			'basket_source_last_run_requests{source="tesco-xapi",status="200"} 2',
		);
		expect(text).toContain(
			`basket_kzp_file_last_date_timestamp_seconds ${Date.parse("2026-12-20T00:00:00Z") / 1000}`,
		);
	});
});
