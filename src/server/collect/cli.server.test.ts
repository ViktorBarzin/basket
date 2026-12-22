/**
 * The collect CLI's flags and its runs, with fake adapters over fixtures
 * (TEST_DATABASE_URL for the runs).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { chainPrice, fakeAdapter, noRoutes } from "#/test/fake-adapter.server";
import { product, productType } from "../db/schema.server";
import { parseCliArgs, runCli, UsageError } from "./cli.server";

describe("parseCliArgs", () => {
	test("reads one Source with fixtures, a forced status and a date", () => {
		expect(
			parseCliArgs([
				"--source",
				"tesco-xapi",
				"--fixtures",
				"--fixture-status",
				"403",
				"--date",
				"2026-12-20",
			]),
		).toEqual({
			sources: ["tesco-xapi"],
			fixtures: true,
			fixtureStatus: 403,
			date: "2026-12-20",
		});
	});

	test.each([
		[[]],
		[["--all"]],
		[["--source", "a", "--all", "--fixtures"]],
		[["--source", "a", "--fixture-status", "403"]],
		[["--source", "a", "--fixtures", "--fixture-status", "abc"]],
		[["--source", "a", "--date", "2026-13-40"]],
		[["--source", "a", "--fixtures", "--zip", "/no/such.zip"]],
		[["--source", "a", "--bogus"]],
	])("refuses %p", (argv) => {
		expect(() => parseCliArgs(argv)).toThrow(UsageError);
	});
});

let database: SeededDatabase;
let root: string;
beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "basket-cli-"));
	await mkdir(join(root, "asda-algolia", "fixtures"), { recursive: true });
	await writeFile(
		join(root, "asda-algolia", "fixtures", "search.json"),
		'{"pence":125}',
	);
	await mkdir(join(root, "iceland-algolia", "fixtures"), { recursive: true });
	await writeFile(
		join(root, "iceland-algolia", "fixtures", "claude-haiku.json"),
		'{"pence":175}',
	);
	if (!testAdminUrl) return;
	database = await seededTestDatabase("cli_test");
});
afterAll(async () => {
	await rm(root, { recursive: true });
	if (testAdminUrl) await database.drop();
});

const asda = fakeAdapter(
	"asda-algolia",
	async function* (ctx) {
		const res = await ctx.http.request({
			url: "https://asda.test/search?q=milk",
		});
		const { pence } = z
			.object({ pence: z.number() })
			.parse(JSON.parse(new TextDecoder().decode(res.body)));
		yield chainPrice("cli-1", pence);
	},
	{ fixtureKey: () => "search.json" },
);
const noFixtures = fakeAdapter("aldi-search", async function* () {
	yield chainPrice("never", 1);
});

describe.skipIf(!testAdminUrl)("runCli", () => {
	test("--all --fixtures runs every adapter that has fixtures and prints each Run as JSON", async () => {
		const lines: string[] = [];
		const { runs, exitCode } = await runCli(
			{ sources: "all", fixtures: true, date: "2026-12-20" },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [asda, noFixtures],
				fixturesRoot: root,
				print: (l) => lines.push(l),
			},
		);
		expect(exitCode).toBe(0);
		expect(runs.map((r) => r.outcome)).toEqual(["ok"]);
		expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
			source: "asda-algolia",
			outcome: "ok",
			pricesSeen: 1,
		});
	});

	test("--all --fixtures then applies the saved types.assign answer and prints how many it typed", async () => {
		await mkdir(join(root, "waitrose-content", "fixtures"), {
			recursive: true,
		});
		const waitrose = fakeAdapter("waitrose-content", async function* () {
			yield chainPrice("cli-saved-1", 140, { name: "CLI Whole Milk 2 Pints" });
			yield chainPrice("cli-saved-2", 90, { name: "CLI Handwash" });
		});
		const lines: string[] = [];
		await runCli(
			{ sources: "all", fixtures: true, date: "2026-12-20" },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [waitrose],
				fixturesRoot: root,
				savedTypes: { GB: { "CLI Whole Milk 2 Pints": "whole-milk-2-pints" } },
				print: (l) => lines.push(l),
			},
		);
		expect(JSON.parse(lines.at(-1) ?? "{}")).toEqual({ savedTypes: 1 });
		const rows = await database.db
			.select({ name: product.name, slug: productType.slug })
			.from(product)
			.leftJoin(productType, eq(productType.id, product.productTypeId))
			.where(inArray(product.code, ["cli-saved-1", "cli-saved-2"]));
		expect(Object.fromEntries(rows.map((r) => [r.name, r.slug]))).toEqual({
			"CLI Whole Milk 2 Pints": "whole-milk-2-pints",
			"CLI Handwash": null,
		});
	});

	test("one --source with --fixtures applies no saved answer", async () => {
		const lines: string[] = [];
		await runCli(
			{ sources: ["asda-algolia"], fixtures: true, date: "2026-12-21" },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [asda],
				fixturesRoot: root,
				savedTypes: { GB: { "Product cli-1 1L": "whole-milk-2-pints" } },
				print: (l) => lines.push(l),
			},
		);
		expect(lines).toHaveLength(1);
		const [row] = await database.db
			.select({ typeId: product.productTypeId })
			.from(product)
			.where(eq(product.code, "cli-1"));
		expect(row?.typeId).toBeNull();
	});

	test("collect.one-attempt-per-run: --fixture-status 403 sends one request, ends blocked and reports it", async () => {
		const lines: string[] = [];
		const { runs, exitCode } = await runCli(
			{ sources: ["asda-algolia"], fixtures: true, fixtureStatus: 403 },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [asda],
				fixturesRoot: root,
				print: (l) => lines.push(l),
			},
		);
		expect(exitCode).toBe(3);
		expect(runs[0]).toMatchObject({
			outcome: "blocked",
			stopStatus: 403,
			requestsByStatus: { "403": 1 },
		});
		expect(lines[0]).toContain('"stopReason":"http_403"');
	});

	test("--fixtures answers Claude calls from the adapter's saved answer, with no call to claude-agent-service", async () => {
		const asksClaude = fakeAdapter("iceland-algolia", async function* (ctx) {
			const { pence } = await ctx.claude.completeJson({
				model: "haiku",
				system: "",
				user: "",
				schema: z.object({ pence: z.number() }),
			});
			yield chainPrice("cli-claude-1", pence);
		});
		const { runs } = await runCli(
			{ sources: ["iceland-algolia"], fixtures: true, date: "2026-12-20" },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [asksClaude],
				fixturesRoot: root,
				print: () => {},
			},
		);
		expect(runs[0]).toMatchObject({ outcome: "ok", pricesSeen: 1 });
	});

	test("--fixtures with no --date collects the adapter's fixtureDate", async () => {
		const dated = {
			...fakeAdapter("glovo-billa", async function* () {
				yield chainPrice("cli-dated-1", 300);
			}),
			fixtureDate: "2026-12-20",
		};
		const { runs } = await runCli(
			{ sources: ["glovo-billa"], fixtures: true },
			{
				db: database.db,
				routes: noRoutes,
				adapters: [dated],
				fixturesRoot: root,
				print: () => {},
			},
		);
		expect(runs[0]).toMatchObject({ outcome: "ok", forDate: "2026-12-20" });
	});

	test("an unknown slug is a usage error", async () => {
		await expect(
			runCli(
				{ sources: ["nope"], fixtures: true },
				{ db: database.db, routes: noRoutes, adapters: [asda] },
			),
		).rejects.toBeInstanceOf(UsageError);
	});
});
