import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";

import { csvLine } from "#/lib/csv";
import { csvValues } from "#/lib/explore-rows";
import { type ViewInput, ViewSchema } from "#/lib/view";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture, type ExploreFixture } from "#/test/explore-data";
import { questions } from "#/test/questions";
import type { Shopper } from "../agent/shopper.server";
import { exportCsv, exportFilename } from "./export.server";
import { runView } from "./run-view.server";

let database: SeededDatabase;
let fixture: ExploreFixture;
const shopper: Shopper = {
	sub: "export-shopper",
	username: "export@example.com",
	via: "session",
	linked: false,
	ownData: true,
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("explore_export_test");
	fixture = await buildExploreFixture(database.db);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await database?.drop();
});

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
	return new Response(stream).text();
}

async function expected(view: ViewInput): Promise<string> {
	const answer = await runView(
		database.db,
		shopper,
		ViewSchema.parse({ ...view, pageSize: 500 }),
	);
	return [
		csvLine(answer.columns.map((c) => c.key)),
		...answer.rows.map((r) => csvLine(csvValues(r, answer.columns))),
	].join("");
}

describe.skipIf(!testAdminUrl)("CSV export", () => {
	test("explore.export: the streamed CSV rows equal runView rows over several batches", async () => {
		const view: ViewInput = {
			show: "prices",
			sort: [{ by: "amount", dir: "asc" }],
		};
		const csv = await readAll(
			await exportCsv(database.db, shopper, ViewSchema.parse(view), {
				batch: 7,
			}),
		);
		expect(csv).toBe(await expected(view));
		const lines = csv.trimEnd().split("\r\n");
		expect(lines[0]?.split(",")).toContain("unitPriceMinor");
		// The fixture holds 59 current Prices: 9 batches of 7.
		expect(lines.length).toBe(60);
		const tescoMilk = lines.find(
			(l) => l.includes("Tesco Semi Skimmed Milk") && l.includes(",shelf,"),
		);
		expect(tescoMilk).toContain(",1.55,1.3644,L,");
		expect(tescoMilk).toContain(",GBP,");
	});

	test("explore.export: no pool connection is held between batches", async () => {
		const stream = await exportCsv(
			database.db,
			shopper,
			ViewSchema.parse({ show: "prices" }),
			{ batch: 5 },
		);
		const reader = stream.getReader();
		await reader.read();
		const watcher = new SQL({ url: database.url, max: 1 });
		const [row] = (await watcher`
			select count(*)::int as n from pg_stat_activity
			where datname = current_database() and state like 'idle in transaction%'`) as Array<{
			n: number;
		}>;
		await watcher.close();
		expect(row?.n).toBe(0);
		await reader.cancel();
	});

	test("explore.export: groups, pivot and index export in one query", async () => {
		const qs = questions({ gb: fixture.gbToday, bg: fixture.bgToday });
		for (const n of [1, 4, 6]) {
			const view = qs.find((x) => x.n === n)?.view;
			if (!view) throw new Error(`no question ${n}`);
			const csv = await readAll(
				await exportCsv(database.db, shopper, ViewSchema.parse(view)),
			);
			expect(csv).toBe(await expected(view));
		}
		const groups = await readAll(
			await exportCsv(database.db, shopper, ViewSchema.parse(qs[3]?.view)),
		);
		expect(groups.split("\r\n")[0]).toBe(
			"chain,unit,count,minUnit,medianUnit,maxUnit,currency",
		);
		expect(groups.split("\r\n")[1]).toBe("Lidl,kg,1,2.10,2.10,2.10,GBP");
	});

	test("explore.export: the file is named basket-<show>-<date>.csv", () => {
		expect(exportFilename("groups", "2026-12-21")).toBe(
			"basket-groups-2026-12-21.csv",
		);
	});
});
