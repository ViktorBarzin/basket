/**
 * /api/v1 and /api/mcp over HTTP against the built server (`bun run build`
 * first), the explore fixture (TEST_DATABASE_URL) and the mock Authentik:
 * tokens, links, the error envelope, the registry's answer shapes, the MCP
 * tools, and the same rows from the page, the API and MCP for each set
 * question (agent.*, outcome.agent-matches-ui).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
	type BuiltServer,
	CookieJar,
	follow,
	type MockAuthentik,
	startBuiltServer,
	startMockAuthentik,
} from "@viktorbarzin/auth/testing";
import { and, inArray, isNull } from "drizzle-orm";
import { fromCrossJSON, type SerovalNode, toJSONAsync } from "seroval";

import { app } from "#/app.config";
import { ViewAnswer } from "#/lib/explore-rows";
import { type View, ViewSchema } from "#/lib/view";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { buildExploreFixture, type ExploreFixture } from "#/test/explore-data";
import { questions } from "#/test/questions";
import { buy, chainId, makeStore, typeId } from "#/test/receipts-data.server";
import { agentLinkCode, product } from "../db/schema.server";
import { Catalog } from "../explore/catalog.server";
import { TypeDetail } from "../explore/history.server";
import { runView } from "../explore/run-view.server";
import { SearchAnswer } from "../explore/search.server";
import { addMyStore } from "../split/my-stores.server";
import { MCP_TOOLS } from "./mcp.server";
import { AgentLinked, DueListAnswer, Me, SplitAnswer } from "./registry.server";
import { createLinkCode, type Shopper } from "./shopper.server";

const APP_DIR = resolve(import.meta.dir, "../../..");
const ENTRY = resolve(APP_DIR, ".output/server/index.mjs");
const SSR_DIR = resolve(APP_DIR, ".output/server/_ssr");
const ready = Boolean(testAdminUrl) && existsSync(ENTRY);

let database: SeededDatabase;
let fixture: ExploreFixture;
let mock: MockAuthentik;
let server: BuiltServer;
let member: CookieJar;
let memberSub: string;
/** A token that is never linked. */
let loneToken: string;
/** A token linked to the member in the first link test. */
let agentToken: string;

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
async function callFn(name: string, data: unknown): Promise<unknown> {
	const id = serverFnIds().get(name);
	if (!id) throw new Error(`no server function ${name} in the build`);
	const payload = JSON.stringify(await toJSONAsync({ data }));
	const res = await fetch(
		`${server.origin}/_serverFn/${id}?payload=${encodeURIComponent(payload)}`,
		{
			headers: {
				"x-tsr-serverFn": "true",
				accept: "application/json",
				cookie: member.header(),
			},
		},
	);
	if (!res.ok) throw new Error(`${name} answered ${res.status}`);
	const json = (await res.json()) as SerovalNode;
	const envelope =
		res.headers.get("x-tss-serialized") === "true"
			? fromCrossJSON<{ result?: unknown }>(json, {
					refs: new Map(),
					plugins: [],
				})
			: json;
	return typeof envelope === "object" &&
		envelope !== null &&
		"result" in envelope
		? envelope.result
		: envelope;
}

function bearer(token: string): Record<string, string> {
	return { authorization: `Bearer ${token}` };
}

async function api(
	path: string,
	init: { token?: string; body?: unknown; jar?: CookieJar } = {},
): Promise<Response> {
	const headers: Record<string, string> = {
		...(init.token ? bearer(init.token) : {}),
		...(init.jar ? { cookie: init.jar.header() } : {}),
	};
	if (init.body === undefined)
		return fetch(`${server.origin}${path}`, { headers });
	return fetch(`${server.origin}${path}`, {
		method: "POST",
		headers: {
			...headers,
			"content-type": "application/json",
			origin: server.origin,
		},
		body: JSON.stringify(init.body),
	});
}

async function mcpClient(token: string): Promise<Client> {
	const client = new Client({ name: "basket-test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${server.origin}/api/mcp`), {
			requestInit: { headers: bearer(token) },
		}),
	);
	return client;
}

async function agentTokenFor(username: string): Promise<string> {
	const user = mock.addUser({ username, groups: [app.agentsGroup] });
	return mock.mintAccessToken({
		sub: user.uid,
		preferred_username: user.username,
		groups: user.groups,
	});
}

beforeAll(async () => {
	if (!ready) return;
	database = await seededTestDatabase("agent_http_test");
	fixture = await buildExploreFixture(database.db);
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
	const shopper = mock.addUser({
		username: "shopper@example.com",
		groups: [app.usersGroup],
	});
	memberSub = shopper.uid;
	mock.session = null;
	mock.loginAs = "shopper@example.com";
	member = new CookieJar();
	await follow(
		`${server.origin}/api/auth/start?return=%2F`,
		member,
		server.origin,
	);
	loneToken = await agentTokenFor("lone-agent");
	agentToken = await agentTokenFor("linked-agent");
}, 90_000);

afterAll(async () => {
	if (!ready) return;
	await server?.stop();
	await mock?.stop();
	await database?.drop();
});

const GB_DAIRY = {
	show: "prices",
	countries: ["GB"],
	categories: ["dairy-eggs"],
} as const;

describe.skipIf(!ready)("agent HTTP routes", () => {
	test("agent.token-required: no token or a bad token answers 401", async () => {
		expect((await api("/api/v1/query", { body: GB_DAIRY })).status).toBe(401);
		expect((await api("/api/v1/catalog")).status).toBe(401);
		expect((await api("/api/v1/catalog", { token: "not-a-jwt" })).status).toBe(
			401,
		);
		const mcp = await fetch(`${server.origin}/api/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(mcp.status).toBe(401);
	});

	test("agent.self-describing: openapi.json and guide.md answer without a token", async () => {
		const openapi = await api("/api/v1/openapi.json");
		expect(openapi.status).toBe(200);
		const doc = (await openapi.json()) as { openapi: string; paths: object };
		expect(doc.openapi).toBe("3.1.0");
		expect(Object.keys(doc.paths)).toContain("/api/v1/query");
		const guide = await api("/api/v1/guide.md");
		expect(guide.status).toBe(200);
		expect(guide.headers.get("content-type")).toContain("text/markdown");
		expect(await guide.text()).toContain("# Basket for agents");
	});

	test("agent.token-required: an unlinked token reads shared data, and per-Shopper routes answer 409 with the steps", async () => {
		const me = Me.parse(
			await (await api("/api/v1/me", { token: loneToken })).json(),
		);
		expect(me).toEqual({
			username: "lone-agent",
			via: "token",
			linked: false,
			ownData: false,
		});
		const query = await api("/api/v1/query", {
			token: loneToken,
			body: GB_DAIRY,
		});
		expect(query.status).toBe(200);
		expect(ViewAnswer.parse(await query.json()).rows.length).toBeGreaterThan(0);
		for (const path of ["/api/v1/due?country=GB", "/api/v1/split?country=GB"]) {
			const res = await api(path, { token: loneToken });
			expect(res.status).toBe(409);
			const body = (await res.json()) as {
				error: { code: string; steps: string[] };
			};
			expect(body.error.code).toBe("agent_not_linked");
			expect(body.error.steps.length).toBe(3);
		}
	});

	test("agent.token-required: a token links with the Shopper's code; a session cannot", async () => {
		const { code } = await createLinkCode(database.db, memberSub);
		const bySession = await api("/api/v1/agent-link", {
			jar: member,
			body: { code },
		});
		expect(bySession.status).toBe(400);
		const res = await api("/api/v1/agent-link", {
			token: agentToken,
			body: { code },
		});
		expect(res.status).toBe(200);
		expect(AgentLinked.parse(await res.json()).linked).toBe(true);
		const again = await api("/api/v1/agent-link", {
			token: loneToken,
			body: { code },
		});
		expect(again.status).toBe(400);
		expect(
			((await again.json()) as { error: { code: string } }).error.code,
		).toBe("link_code_invalid");
		const me = Me.parse(
			await (await api("/api/v1/me", { token: agentToken })).json(),
		);
		expect(me.linked).toBe(true);
		expect(me.ownData).toBe(true);
	});

	test("agent.token-required: a linked token cannot call the Shopper's server functions", async () => {
		const ids = serverFnIds();
		const mint = ids.get("createAgentLinkCode");
		const list = ids.get("listAgentLinks");
		if (!mint || !list)
			throw new Error("agent server functions not in the build");
		const before = await database.db.$count(agentLinkCode);
		const post = await fetch(`${server.origin}/_serverFn/${mint}`, {
			method: "POST",
			headers: {
				...bearer(agentToken),
				"x-tsr-serverFn": "true",
				accept: "application/json",
				"content-type": "application/json",
				origin: server.origin,
			},
			body: JSON.stringify(await toJSONAsync({ data: undefined })),
		});
		expect(post.status).toBe(403);
		const payload = encodeURIComponent(
			JSON.stringify(await toJSONAsync({ data: undefined })),
		);
		const get = await fetch(
			`${server.origin}/_serverFn/${list}?payload=${payload}`,
			{
				headers: {
					...bearer(agentToken),
					"x-tsr-serverFn": "true",
					accept: "application/json",
				},
			},
		);
		expect(get.status).toBe(403);
		const after = await database.db.$count(agentLinkCode);
		expect(after).toEqual(before);
	});

	test("agent.tools: a linked token reads its Shopper's Due list and Split", async () => {
		const due = await api("/api/v1/due?country=GB", { token: agentToken });
		expect(due.status).toBe(200);
		const empty = DueListAnswer.parse(await due.json());
		expect(empty.country).toBe("GB");
		expect(empty.items).toEqual([]);
		// Read-only: an agent's read makes no Trip.
		expect(empty.trip).toBeNull();
		const milk = await typeId(database.db, "semi-skimmed-milk-2-pints");
		const tescoStore = await makeStore(database.db, {
			chainId: await chainId(database.db, "GB", "tesco"),
			name: "Tesco Express Agent Test",
		});
		await buy(database.db, {
			ownerSub: memberSub,
			storeId: tescoStore,
			countryCode: "GB",
			typeId: milk,
			today: fixture.gbToday,
			daysAgo: [21, 14, 7],
		});
		const list = DueListAnswer.parse(
			await (await api("/api/v1/due", { token: agentToken })).json(),
		);
		expect(list.items.map((i) => i.type.id)).toEqual([milk]);
		// No My stores yet: the milk is listed apart, and nothing is totalled.
		const before = await api("/api/v1/split?country=GB", { token: agentToken });
		expect(before.status).toBe(200);
		const empty2 = SplitAnswer.parse(await before.json());
		expect(empty2.split.stores).toEqual([]);
		expect(empty2.split.unpriced.map((u) => u.productTypeId)).toEqual([milk]);
		await addMyStore(database.db, memberSub, tescoStore, {
			send: async () => null,
		});
		const split = SplitAnswer.parse(
			await (
				await api("/api/v1/split?country=GB", { token: agentToken })
			).json(),
		);
		expect(split.trip).toBeNull();
		expect(split.myStores.map((s) => s.id)).toEqual([tescoStore]);
		expect(split.split.stores.map((s) => s.storeId)).toEqual([tescoStore]);
		expect(split.split.stores[0]?.items.map((i) => i.productTypeId)).toEqual([
			milk,
		]);
		expect(split.split.totalMinor).toBeGreaterThan(0);
	});

	test("agent.self-describing: a wrong View answers 400 invalid_view with the field that is wrong", async () => {
		const res = await api("/api/v1/query", {
			token: loneToken,
			body: { show: "index", countries: ["GB", "BG"] },
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as {
			error: { code: string; details: { path: string }[] };
		};
		expect(body.error.code).toBe("invalid_view");
		expect(body.error.details.map((d) => d.path)).toContain("countries");
		const bad = await api("/api/v1/query", {
			token: loneToken,
			body: { show: "prices", colour: "red" },
		});
		expect(bad.status).toBe(400);
	});

	test("agent.self-describing: an unknown Chain key answers 400 invalid_view naming the key and the catalog", async () => {
		const res = await api("/api/v1/query", {
			token: loneToken,
			body: { show: "prices", countries: ["GB"], chains: ["gb-nosuch"] },
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as {
			error: { code: string; message: string; details: { path: string }[] };
		};
		expect(body.error.code).toBe("invalid_view");
		expect(body.error.message).toContain("gb-nosuch");
		expect(body.error.message).toContain("GET /api/v1/catalog");
		expect(body.error.details.map((d) => d.path)).toEqual(["chains"]);
		const shape = await api("/api/v1/query", {
			token: loneToken,
			body: { show: "prices", chains: ["tesco"] },
		});
		expect(shape.status).toBe(400);
		const shapeBody = (await shape.json()) as { error: { message: string } };
		expect(shapeBody.error.message).toContain("GET /api/v1/catalog");
	});

	test("explore.view-in-link: a pasted /explore link answers the same rows as its View", async () => {
		const view = {
			show: "groups",
			countries: ["GB"],
			categories: ["dairy-eggs"],
			groupBy: ["chain"],
			sort: [{ by: "min", dir: "asc" }],
		};
		const search = new URLSearchParams(
			Object.entries(view).map(([k, v]) => [
				k,
				typeof v === "string" ? v : JSON.stringify(v),
			]),
		);
		const link = `${server.origin}/explore?${search}`;
		const byLink = ViewAnswer.parse(
			await (
				await api("/api/v1/query", { token: loneToken, body: { link } })
			).json(),
		);
		const byView = ViewAnswer.parse(
			await (
				await api("/api/v1/query", { token: loneToken, body: view })
			).json(),
		);
		expect(byLink.rows.length).toBeGreaterThan(0);
		expect(byLink.rows).toEqual(byView.rows);
		const elsewhere = await api("/api/v1/query", {
			token: loneToken,
			body: { link: "https://example.com/explore?show=prices" },
		});
		expect(elsewhere.status).toBe(400);
		expect(
			((await elsewhere.json()) as { error: { code: string } }).error.code,
		).toBe("invalid_link");
	});

	test("agent.same-queries: catalog, search, types and export answer the registry's shapes", async () => {
		const catalog = Catalog.parse(
			await (
				await api("/api/v1/catalog?country=GB", { token: loneToken })
			).json(),
		);
		expect(catalog.chains.map((c) => c.key)).toContain("gb-tesco");
		const search = SearchAnswer.parse(
			await (
				await api("/api/v1/search?q=butter&country=GB", { token: loneToken })
			).json(),
		);
		expect(search.types.length).toBeGreaterThan(0);
		const type = await api(
			"/api/v1/types/semi-skimmed-milk-2-pints?country=GB",
			{ token: loneToken },
		);
		expect(type.status).toBe(200);
		TypeDetail.parse(await type.json());
		const missing = await api("/api/v1/types/no-such-type?country=GB", {
			token: loneToken,
		});
		expect(missing.status).toBe(404);
		const csv = await api(
			`/api/v1/export.csv?view=${encodeURIComponent(JSON.stringify(GB_DAIRY))}`,
			{ token: loneToken },
		);
		expect(csv.status).toBe(200);
		expect(csv.headers.get("content-type")).toContain("text/csv");
		expect(csv.headers.get("content-disposition")).toContain(".csv");
		const lines = (await csv.text()).trim().split("\r\n");
		expect(lines[0]).toContain("unitPrice");
		expect(lines.length).toBeGreaterThan(1);
	});
});

describe.skipIf(!ready)("MCP tools", () => {
	test("agent.tools: tools/list gives the six read-only tools with their schemas", async () => {
		const client = await mcpClient(loneToken);
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOLS].sort());
		for (const t of tools) {
			expect(t.annotations?.readOnlyHint).toBe(true);
			expect(t.inputSchema.type).toBe("object");
			expect(t.description?.length ?? 0).toBeGreaterThan(10);
		}
		await client.close();
	});

	test("agent.tools: get_split on an unlinked token answers agent_not_linked; get_due_list on a linked token answers the Due list", async () => {
		const lone = await mcpClient(loneToken);
		const unlinked = await lone.callTool({
			name: "get_split",
			arguments: { country: "GB" },
		});
		expect(unlinked.isError).toBe(true);
		expect(JSON.stringify(unlinked.content)).toContain("agent_not_linked");
		await lone.close();
		const linked = await mcpClient(agentToken);
		const due = await linked.callTool({
			name: "get_due_list",
			arguments: { country: "GB" },
		});
		expect(due.isError).toBeFalsy();
		expect(DueListAnswer.parse(due.structuredContent).country).toBe("GB");
		const split = await linked.callTool({
			name: "get_split",
			arguments: { country: "GB" },
		});
		expect(split.isError).toBeFalsy();
		expect(SplitAnswer.parse(split.structuredContent).country).toBe("GB");
		await linked.close();
	});

	test("product.photo: get_split's answer with Product photos matches the output schema a client reads from tools/list", async () => {
		const rest = SplitAnswer.parse(
			await (
				await api("/api/v1/split?country=GB", { token: agentToken })
			).json(),
		);
		const ids = rest.split.stores.flatMap((st) =>
			st.items.map((i) => i.productId),
		);
		expect(ids.length).toBeGreaterThan(0);
		await database.db
			.update(product)
			.set({ imageUrl: "https://cdn.test/agent-split.jpg" })
			.where(and(inArray(product.id, ids), isNull(product.imageUrl)));
		const client = await mcpClient(agentToken);
		// tools/list first: the SDK client then checks each answer against
		// the tool's output schema, as Claude Code does.
		await client.listTools();
		const split = await client.callTool({
			name: "get_split",
			arguments: { country: "GB" },
		});
		expect(split.isError).toBeFalsy();
		const answer = SplitAnswer.parse(split.structuredContent);
		for (const id of ids) expect(answer.productPhotos[id]).toBeString();
		await client.close();
	});

	test("agent.tools: get_price_index takes one Country and no show", async () => {
		const client = await mcpClient(loneToken);
		const ok = await client.callTool({
			name: "get_price_index",
			arguments: { countries: ["BG"], categories: ["bakery"] },
		});
		expect(ok.isError).toBeFalsy();
		const answer = ViewAnswer.parse(ok.structuredContent);
		expect(answer.rows.length).toBe(3);
		const withShow = await client.callTool({
			name: "get_price_index",
			arguments: { countries: ["BG"], show: "prices" },
		});
		expect(withShow.isError).toBe(true);
		await client.close();
	});

	test("agent.tools: /api/mcp answers 405 to GET and DELETE in stateless mode", async () => {
		for (const method of ["GET", "DELETE"]) {
			const res = await fetch(`${server.origin}/api/mcp`, {
				method,
				headers: { ...bearer(loneToken), accept: "text/event-stream" },
			});
			expect(res.status).toBe(405);
		}
	});
});

/**
 * The page's rows: runViewFn over HTTP with the member's cookie once a page
 * imports it (Start builds only the server functions a route reaches), else
 * the same runView call runViewFn makes, for the member's own Shopper.
 */
async function pageRows(view: View): Promise<ViewAnswer["rows"]> {
	if (serverFnIds().has("runViewFn"))
		return ViewAnswer.parse(await callFn("runViewFn", view)).rows;
	const shopper: Shopper = {
		sub: memberSub,
		username: "shopper@example.com",
		via: "session",
		linked: false,
		ownData: true,
	};
	return ViewAnswer.parse(await runView(database.db, shopper, view)).rows;
}

describe.skipIf(!ready)("the same rows on every surface", () => {
	test("outcome.agent-matches-ui: each set question answers the same rows from the page, the API and MCP", async () => {
		const set = questions({ gb: fixture.gbToday, bg: fixture.bgToday });
		expect(set.length).toBe(10);
		const client = await mcpClient(agentToken);
		for (const q of set) {
			const page = await pageRows(ViewSchema.parse(q.view));
			const http = ViewAnswer.parse(
				await (
					await api("/api/v1/query", { token: agentToken, body: q.view })
				).json(),
			);
			const tool = await client.callTool({
				name: "query_prices",
				arguments: q.view,
			});
			expect(tool.isError, `question ${q.n}`).toBeFalsy();
			const mcp = ViewAnswer.parse(tool.structuredContent);
			expect(http.rows, `question ${q.n}`).toEqual(page);
			expect(mcp.rows, `question ${q.n}`).toEqual(page);
			expect(page.length, `question ${q.n}`).toBeGreaterThan(0);
		}
		await client.close();
	}, 60_000);
});
