/**
 * The built collect entrypoint (.output/entrypoints/collect.js) as a person
 * runs it, against a seeded test database. Needs `bun run build` and
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";

const ROOT = resolve(import.meta.dir, "../../..");
const ENTRYPOINT = resolve(ROOT, ".output/entrypoints/collect.js");
const ready = Boolean(testAdminUrl) && existsSync(ENTRYPOINT);

let database: SeededDatabase;
beforeAll(async () => {
	if (!ready) return;
	database = await seededTestDatabase("collect_cli_test");
});
afterAll(async () => {
	if (ready) await database.drop();
});

describe.skipIf(!ready)("bun run collect", () => {
	test("collect.one-attempt-per-run: --source tesco-xapi --fixtures --fixture-status 403 sends one request, ends blocked and reports it", async () => {
		const proc = Bun.spawn(
			[
				process.execPath,
				ENTRYPOINT,
				"--source",
				"tesco-xapi",
				"--fixtures",
				"--fixture-status",
				"403",
			],
			{
				cwd: ROOT,
				env: { ...process.env, DATABASE_URL: database.url },
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			proc.exited,
		]);
		expect(exitCode).toBe(3);
		const line = stdout
			.split("\n")
			.find((l) => l.startsWith('{"source":"tesco-xapi"'));
		expect(JSON.parse(line ?? "{}")).toMatchObject({
			source: "tesco-xapi",
			outcome: "blocked",
			stopStatus: 403,
			stopReason: "http_403",
			requestsByStatus: { "403": 1 },
		});
	}, 60_000);
});
