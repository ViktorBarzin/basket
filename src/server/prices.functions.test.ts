/**
 * The price server functions over HTTP, as the browser calls them, against
 * the built server (`bun run build` first), a seeded Postgres
 * (TEST_DATABASE_URL) and the mock Authentik: 401 to a signed-out caller,
 * the shapes in contracts/ui.md to a member.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	type BuiltServer,
	CookieJar,
	follow,
	type MockAuthentik,
	startBuiltServer,
	startMockAuthentik,
} from "@viktorbarzin/auth/testing";
import { eq } from "drizzle-orm";
import { fromCrossJSON, type SerovalNode, toJSONAsync } from "seroval";

import { app } from "#/app.config";
import { todayIn } from "#/lib/dates";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { price, product, productType, run } from "./db/schema.server";
import { chainIdBySlug, sourceIdBySlug } from "./db/seed.server";

const APP_DIR = resolve(import.meta.dir, "../..");
const ENTRY = resolve(APP_DIR, ".output/server/index.mjs");
const SSR_DIR = resolve(APP_DIR, ".output/server/_ssr");
const ready = Boolean(testAdminUrl) && existsSync(ENTRY);

let database: SeededDatabase;
let mock: MockAuthentik;
let server: BuiltServer;
let member: CookieJar;
let milkTypeId: string;
let productId: string;

/** The id Start gave each server function in this build, by export name. */
function serverFnIds(): Map<string, string> {
	const ids = new Map<string, string>();
	const ssr = readdirSync(SSR_DIR).find((f) => /^ssr\.m?js$/.test(f));
	if (!ssr) throw new Error("no ssr bundle: run bun run build");
	const text = readFileSync(resolve(SSR_DIR, ssr), "utf8");
	for (const m of text.matchAll(
		/"([0-9a-f]{64})":\s*\{\s*functionName:\s*"(\w+)_createServerFn_handler"/g,
	))
		if (m[1] && m[2]) ids.set(m[2], m[1]);
	return ids;
}

/** Calls a GET server function the way Start's client does. */
async function callFn(
	name: string,
	data: unknown,
	jar: CookieJar | null,
): Promise<{ status: number; body: unknown }> {
	const id = serverFnIds().get(name);
	if (!id) throw new Error(`no server function ${name} in the build`);
	const payload = JSON.stringify(await toJSONAsync({ data }));
	const res = await fetch(
		`${server.origin}/_serverFn/${id}?payload=${encodeURIComponent(payload)}`,
		{
			headers: {
				"x-tsr-serverFn": "true",
				accept: "application/json",
				...(jar ? { cookie: jar.header() } : {}),
			},
		},
	);
	// An error answer carries the error through Start's own seroval plugins;
	// only its status matters here.
	if (!res.ok) return { status: res.status, body: null };
	const json = (await res.json()) as SerovalNode;
	// Start wraps a function's answer as `{result}` (or `{error}`).
	const envelope =
		res.headers.get("x-tss-serialized") === "true"
			? fromCrossJSON<{ result?: unknown }>(json, {
					refs: new Map(),
					plugins: [],
				})
			: json;
	const body =
		typeof envelope === "object" && envelope !== null && "result" in envelope
			? envelope.result
			: envelope;
	return { status: res.status, body };
}

beforeAll(async () => {
	if (!ready) return;
	database = await seededTestDatabase("prices_fn_test");
	const today = todayIn("Europe/London");
	const [milk] = await database.db
		.select()
		.from(productType)
		.where(eq(productType.slug, "semi-skimmed-milk-2-pints"));
	if (!milk) throw new Error("no semi-skimmed milk type");
	milkTypeId = milk.id;
	const [row] = await database.db
		.insert(product)
		.values({
			chainId: await chainIdBySlug(database.db, "GB", "tesco"),
			code: "fn-test-milk",
			name: "Tesco British Semi Skimmed Milk 2 Pints",
			brand: "Tesco",
			sizeQuantity: 1136,
			sizeUnit: "ml",
			productTypeId: milkTypeId,
			typeSource: "claude",
		})
		.returning();
	if (!row) throw new Error("no product");
	productId = row.id;
	const tesco = await sourceIdBySlug(database.db, "tesco-xapi");
	await database.db.insert(run).values({
		sourceId: tesco,
		coverage: "partial",
		forDate: today,
		outcome: "ok",
		finishedAt: new Date(),
		pricesSeen: 1,
	});
	await database.db.insert(price).values([
		{
			productId,
			sourceId: tesco,
			kind: "shelf",
			amountMinor: 145,
			seenFrom: "2026-11-01",
			seenTo: "2026-11-30",
			lastSeenOn: "2026-11-30",
		},
		{
			productId,
			sourceId: tesco,
			kind: "shelf",
			amountMinor: 155,
			seenFrom: "2026-12-01",
			lastSeenOn: today,
		},
		{
			productId,
			sourceId: tesco,
			kind: "card",
			amountMinor: 130,
			seenFrom: "2026-12-01",
			lastSeenOn: today,
		},
	]);
	mock = await startMockAuthentik({
		clientId: app.slug,
		usersGroup: app.usersGroup,
	});
	server = await startBuiltServer({
		entry: ENTRY,
		cwd: APP_DIR,
		env: {
			DATABASE_URL: database.url,
			OIDC_DISCOVERY_URL: mock.discoveryUrl,
			OIDC_CLIENT_ID: mock.clientId,
			OIDC_CLIENT_SECRET: mock.clientSecret,
			BETTER_AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
			AUTHENTIK_API_URL: mock.apiUrl,
			AUTHENTIK_READER_TOKEN: mock.readerToken,
			AUTHENTIK_APPROVER_TOKEN: mock.approverToken,
		},
		origin: (port) => ({ PUBLIC_ORIGINS: `http://127.0.0.1:${port}` }),
	});
	mock.addUser({ username: "shopper@example.com", groups: [app.usersGroup] });
	mock.session = null;
	mock.loginAs = "shopper@example.com";
	member = new CookieJar();
	await follow(
		`${server.origin}/api/auth/start?return=%2F`,
		member,
		server.origin,
	);
}, 60_000);

afterAll(async () => {
	if (!ready) return;
	await server?.stop();
	await mock?.stop();
	await database?.drop();
});

describe.skipIf(!ready)("price server functions", () => {
	test("searchTypes, getTypeComparison, getProduct, and listSources answer 401 to a signed-out caller", async () => {
		const calls: Array<[string, unknown]> = [
			["searchTypes", { country: "GB", q: "milk" }],
			["getTypeComparison", { typeId: milkTypeId, country: "GB" }],
			["getProduct", { productId }],
			["listSources", {}],
		];
		for (const [name, data] of calls) {
			const res = await callFn(name, data, null);
			expect(res.status).toBe(401);
		}
	});

	test("searchTypes gives a member {id, name, unit, band} in both languages", async () => {
		const res = await callFn(
			"searchTypes",
			{ country: "GB", q: "semi-skimmed" },
			member,
		);
		expect(res.status).toBe(200);
		const types = res.body as Array<Record<string, unknown>>;
		const milk = types.find((t) => t.id === milkTypeId);
		expect(milk).toMatchObject({
			name: "semi-skimmed milk, 2 pints",
			nameEn: "semi-skimmed milk, 2 pints",
			unit: "ml",
			band: [500, 2500],
		});
		expect(typeof milk?.nameBg).toBe("string");
	});

	test("price.has-kind-and-source: getTypeComparison gives a member rows with unit price, kind, source and date seen", async () => {
		const res = await callFn(
			"getTypeComparison",
			{ typeId: milkTypeId, country: "GB" },
			member,
		);
		expect(res.status).toBe(200);
		const body = res.body as {
			type: { id: string };
			rows: Array<Record<string, unknown>>;
			outsideBand: unknown[];
			stale: unknown[];
			stores: unknown[];
		};
		expect(body.type.id).toBe(milkTypeId);
		expect(body.outsideBand).toEqual([]);
		expect(body.stale).toEqual([]);
		expect(body.stores).toEqual([]);
		expect(body.rows).toHaveLength(1);
		expect(body.rows[0]).toMatchObject({
			chain: { slug: "tesco", name: "Tesco", loyaltyCardName: "Clubcard" },
			product: {
				id: productId,
				name: "Tesco British Semi Skimmed Milk 2 Pints",
			},
			kind: "shelf",
			amountMinor: 155,
			unitPriceMinor: 136.44,
			unitLabel: "per L",
			source: { slug: "tesco-xapi", kind: "online" },
			seenOn: todayIn("Europe/London"),
			online: true,
			stale: false,
			mayIncludeCard: false,
			card: { kind: "card", amountMinor: 130 },
		});
	});

	test("getTypeComparison answers null for an unknown type", async () => {
		const res = await callFn(
			"getTypeComparison",
			{ typeId: "00000000-0000-4000-8000-000000000000", country: "GB" },
			member,
		);
		expect(res.status).toBe(200);
		expect(res.body).toBeNull();
	});

	test("price.history-kept: getProduct returns every interval of a Product", async () => {
		const res = await callFn("getProduct", { productId }, member);
		expect(res.status).toBe(200);
		const body = res.body as {
			product: Record<string, unknown>;
			chain: Record<string, unknown>;
			type: Record<string, unknown>;
			history: Array<Record<string, unknown>>;
		};
		expect(body.product).toMatchObject({
			id: productId,
			code: "fn-test-milk",
			size: { quantity: 1136, unit: "ml", packCount: 1 },
		});
		expect(body.chain).toMatchObject({ name: "Tesco", country: "GB" });
		expect(body.type).toMatchObject({ id: milkTypeId });
		expect(
			body.history.map((h) => [h.kind, h.amountMinor, h.seenFrom, h.seenTo]),
		).toEqual([
			["card", 130, "2026-12-01", null],
			["shelf", 155, "2026-12-01", null],
			["shelf", 145, "2026-11-01", "2026-11-30"],
		]);
	});

	test("fresh.source-status-visible: listSources gives each Source with Chain, Country, status and last good run", async () => {
		const res = await callFn("listSources", { country: "GB" }, member);
		expect(res.status).toBe(200);
		const sources = res.body as Array<Record<string, unknown>>;
		const tesco = sources.find((s) => s.slug === "tesco-xapi");
		expect(tesco).toMatchObject({
			chain: "Tesco",
			country: "GB",
			status: "ok",
			lastOutcome: "ok",
			stopReason: null,
		});
		expect(typeof tesco?.lastGoodRunAt).toBe("string");
		expect(sources.every((s) => s.country === "GB")).toBe(true);
	});
});
