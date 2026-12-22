/**
 * Search in a database with the C locale, as the shared cluster has
 * (research R8): `lower()` there leaves Cyrillic capitals alone, so only the
 * ICU collation makes "МЛЯКО" find "мляко".
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { runMigrations } from "@viktorbarzin/pg";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { app } from "#/app.config";
import * as schema from "#/server/db/schema.server";
import { seedDatabase } from "#/server/db/seed.server";
import type { Db } from "#/server/db.server";
import { testAdminUrl } from "#/test/database.server";
import { buildExploreFixture } from "#/test/explore-data";
import { searchCatalog } from "./search.server";

const name = `explore_search_c_${Math.random().toString(36).slice(2, 10)}`;
let admin: SQL;
let client: SQL;
let db: Db;

beforeAll(async () => {
	if (!testAdminUrl) return;
	admin = new SQL({ url: testAdminUrl, max: 1 });
	await admin.unsafe(`create database ${name} locale 'C' template template0`);
	const url = new URL(testAdminUrl);
	url.pathname = `/${name}`;
	const migrator = new SQL({ url: url.toString(), max: 1 });
	await runMigrations(migrator, {
		migrationsFolder: resolve(import.meta.dir, "../../../drizzle"),
		lockKey: app.migrationLockKey,
	});
	await migrator.close();
	client = new SQL({ url: url.toString(), max: 2 });
	db = drizzle({ client, schema });
	await seedDatabase(db);
	await buildExploreFixture(db);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await client?.close();
	await admin?.unsafe(`drop database if exists ${name} with (force)`);
	await admin?.close();
});

describe.skipIf(!testAdminUrl)("searchCatalog", () => {
	test("explore.search: the database is in the C locale, where lower() leaves Cyrillic alone", async () => {
		const [row] =
			(await client`select datctype, lower('МЛЯКО') as plain from pg_database where datname = current_database()`) as Array<{
				datctype: string;
				plain: string;
			}>;
		expect(row?.datctype).toBe("C");
		expect(row?.plain).toBe("МЛЯКО");
	});

	test("explore.search: a Bulgarian query in capitals finds the lower-case name", async () => {
		const answer = await searchCatalog(db, {
			q: "ПРЯСНО МЛЯКО",
			country: "BG",
		});
		expect(answer.types.map((t) => t.slug)).toContain("fresh-milk-3-1l");
		expect(answer.products.map((p) => p.name)).toContain("Прясно мляко 3% 1 л");
		expect(answer.products.every((p) => p.chain.startsWith("bg-"))).toBe(true);
	});

	test("explore.search: an English query finds the type and its Products", async () => {
		const answer = await searchCatalog(db, {
			q: "Mature Cheddar",
			country: "GB",
		});
		expect(answer.types.map((t) => t.slug)).toEqual(["mature-cheddar-400g"]);
		expect(answer.types[0]).toMatchObject({
			category: "dairy-eggs",
			unit: "g",
		});
		expect(answer.products.map((p) => p.chain).sort()).toEqual([
			"gb-aldi",
			"gb-asda",
			"gb-lidl",
			"gb-tesco",
		]);
		expect(answer.products.find((p) => p.chain === "gb-tesco")?.sizeLabel).toBe(
			"400 g",
		);
	});

	test("explore.search: prefix matches rank above inner matches, then shorter names", async () => {
		const lurpak = await searchCatalog(db, { q: "lurpak", country: "GB" });
		expect(lurpak.products.map((p) => p.name)).toEqual([
			"Lurpak Butter 250g",
			"Lurpak Slightly Salted Butter 250g",
		]);
		const butter = await searchCatalog(db, { q: "butter", country: "GB" });
		const names = butter.products.map((p) => p.name);
		expect(names.slice(0, 3).sort()).toEqual([
			"Anchor Butter 250g",
			"Cowbelle Butter 250g",
			"Lurpak Butter 250g",
		]);
		expect(names.at(-1)).toBe("Lurpak Slightly Salted Butter 250g");
		const types = await searchCatalog(db, { q: "milk", country: "GB" });
		expect(types.types.map((t) => t.slug)).toContain(
			"semi-skimmed-milk-2-pints",
		);
		const limited = await searchCatalog(db, { q: "milk", limit: 2 });
		expect(limited.products).toHaveLength(2);
	});
});
