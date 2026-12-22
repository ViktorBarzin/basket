/**
 * The read-only SQL views in schema `agent` (agent.read-only-sql; research
 * R12): role basket_agent_ro reads every view and nothing else, the views
 * hold no per-Shopper column, and every view and column has a comment.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture } from "#/test/explore-data";

const ROLE = "basket_agent_ro";
const PASSWORD = "agent-ro-test";

let admin: SQL;
let database: SeededDatabase;
let agent: SQL;

beforeAll(async () => {
	if (!testAdminUrl) return;
	admin = new SQL({ url: testAdminUrl, max: 1 });
	// The role is infra's; here it exists before the migrations run, as there.
	await admin.unsafe(`
		do $$ begin
			if not exists (select 1 from pg_roles where rolname = '${ROLE}') then
				create role ${ROLE} login password '${PASSWORD}';
			else
				alter role ${ROLE} login password '${PASSWORD}';
			end if;
		end $$`);
	database = await seededTestDatabase("agent_views_test");
	await buildExploreFixture(database.db);
	const url = new URL(database.url);
	url.username = ROLE;
	url.password = PASSWORD;
	agent = new SQL({ url: url.toString(), max: 1 });
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await agent?.close();
	await database?.drop();
	// Another test database may still grant to it; the role is harmless then.
	await admin.unsafe(`drop role if exists ${ROLE}`).catch(() => undefined);
	await admin?.close();
});

/** The error a statement run as the agent role gives, or null when it worked. */
async function failure(statement: string): Promise<string | null> {
	try {
		await agent.unsafe(statement);
		return null;
	} catch (err) {
		return err instanceof Error ? err.message : String(err);
	}
}

async function views(): Promise<string[]> {
	const rows: { name: string }[] = await database.client`
		select table_name as name from information_schema.views
		where table_schema = 'agent' order by 1`;
	return rows.map((r) => r.name);
}

describe.skipIf(!testAdminUrl)("agent SQL views", () => {
	test("agent.read-only-sql: the agent role reads every view", async () => {
		const names = await views();
		expect(names).toEqual([
			"categories",
			"chains",
			"countries",
			"current_prices",
			"price_index_inputs",
			"prices",
			"product_types",
			"products",
			"sources",
			"stores",
		]);
		for (const name of names)
			await agent.unsafe(`select * from agent.${name} limit 5`);
		const [current] =
			await agent`select count(*)::int as n from agent.current_prices`;
		expect(current.n).toBeGreaterThan(0);
		const stale =
			await agent`select distinct stale from agent.prices order by 1`;
		expect(stale.map((r: { stale: boolean }) => r.stale)).toEqual([
			false,
			true,
		]);
	});

	test("agent.read-only-sql: the agent role cannot read a base table or write anything", async () => {
		expect(await failure("select * from public.price limit 1")).toMatch(
			/permission denied/,
		);
		expect(await failure("select * from public.agent_link limit 1")).toMatch(
			/permission denied/,
		);
		expect(
			await failure("insert into agent.countries (code) values ('XX')"),
		).toMatch(/permission denied|cannot insert/);
		expect(await failure("create table agent.x (a int)")).toMatch(
			/permission denied/,
		);
	});

	test("agent.read-only-sql: no view holds a per-Shopper column", async () => {
		const columns: { name: string }[] = await database.client`
			select column_name as name from information_schema.columns
			where table_schema = 'agent'`;
		const bad = columns
			.map((c) => c.name)
			.filter((n) => /_sub$|^owner|^receipt|^used_by|card_number/.test(n));
		expect(bad).toEqual([]);
	});

	test("agent.read-only-sql: every view and every column has a comment", async () => {
		const missing: { what: string }[] = await database.client`
			select c.relname as what from pg_class c
			join pg_namespace n on n.oid = c.relnamespace
			where n.nspname = 'agent' and c.relkind = 'v'
				and obj_description(c.oid, 'pg_class') is null
			union all
			select c.relname || '.' || a.attname from pg_class c
			join pg_namespace n on n.oid = c.relnamespace
			join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
			where n.nspname = 'agent' and c.relkind = 'v'
				and col_description(c.oid, a.attnum) is null`;
		expect(missing.map((m) => m.what)).toEqual([]);
	});
});
