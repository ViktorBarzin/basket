/**
 * The machine-readable description and the guide (agent.self-describing,
 * agent.guide): every /api/v1 route is in the registry, its examples parse,
 * every $ref resolves, and the guide names every route, tool and SQL view.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defaultParseSearch } from "@tanstack/react-router";

import { ViewSchema } from "#/lib/view";
import { MCP_TOOLS } from "./mcp.server";
import { openApiDocument } from "./openapi.server";
import { QueryBody, registry } from "./registry.server";

const APP_DIR = resolve(import.meta.dir, "../../..");
const routeTree = readFileSync(
	resolve(APP_DIR, "src/routeTree.gen.ts"),
	"utf8",
);
const guide = readFileSync(resolve(APP_DIR, "docs/agents.md"), "utf8");
const viewsSql = readFileSync(
	resolve(APP_DIR, "drizzle/0005_type_best_agent_views.sql"),
	"utf8",
);

type Json = Record<string, unknown>;

function v1Routes(): string[] {
	const paths = new Set<string>();
	for (const m of routeTree.matchAll(/fullPath: '(\/api\/v1\/[^']+)'/g))
		if (m[1]) paths.add(m[1].replace(/\$(\w+)/g, "{$1}"));
	return [...paths].sort();
}

function refs(node: unknown, out: string[] = []): string[] {
	if (Array.isArray(node)) for (const n of node) refs(n, out);
	else if (node && typeof node === "object")
		for (const [k, v] of Object.entries(node)) {
			if (k === "$ref" && typeof v === "string") out.push(v);
			else refs(v, out);
		}
	return out;
}

function resolvePointer(doc: Json, ref: string): unknown {
	let at: unknown = doc;
	for (const part of ref.replace(/^#\//, "").split("/")) {
		if (!at || typeof at !== "object") return undefined;
		at = (at as Json)[part];
	}
	return at;
}

describe("OpenAPI description", () => {
	const doc = openApiDocument("https://basket.example") as Json;
	const paths = doc.paths as Record<string, Record<string, Json>>;

	test("agent.self-describing: every /api/v1 route in the route tree is in the description", () => {
		const routes = v1Routes();
		expect(routes.length).toBeGreaterThanOrEqual(12);
		expect(Object.keys(paths).sort()).toEqual(routes);
		expect(registry.map((e) => e.path).sort()).toEqual(routes);
	});

	test("agent.self-describing: the document is OpenAPI 3.1 with unique operation ids and a 200 answer each", () => {
		expect(doc.openapi).toBe("3.1.0");
		const ids: string[] = [];
		for (const [path, ops] of Object.entries(paths))
			for (const [method, op] of Object.entries(ops)) {
				expect(["get", "post"]).toContain(method);
				expect(typeof op.operationId).toBe("string");
				expect(typeof op.summary).toBe("string");
				ids.push(String(op.operationId));
				const responses = op.responses as Record<string, unknown>;
				expect(responses["200"]).toBeDefined();
				if (path.includes("{"))
					expect((op.parameters as Json[]).some((p) => p.in === "path")).toBe(
						true,
					);
			}
		expect(new Set(ids).size).toBe(ids.length);
	});

	test("agent.self-describing: due and split describe their answer and the link they need", () => {
		for (const path of ["/api/v1/due", "/api/v1/split"]) {
			const op = paths[path]?.get;
			expect(typeof op?.description).toBe("string");
			expect(String(op?.description)).toContain("agent_not_linked");
		}
	});

	test("explore.photos: every answer that names Products or Product types describes their imageUrl", () => {
		const described = (path: string, method: "get" | "post") => {
			const op = paths[path]?.[method];
			const json = JSON.stringify(op?.responses);
			const resolved = refs(op?.responses).map((ref) =>
				JSON.stringify(resolvePointer(doc, ref)),
			);
			return [json, ...resolved].join("");
		};
		for (const [path, method] of [
			["/api/v1/search", "get"],
			["/api/v1/query", "post"],
			["/api/v1/types/{slug}", "get"],
			["/api/v1/due", "get"],
			["/api/v1/split", "get"],
		] as const) {
			const text = described(path, method);
			expect(text).toContain('"imageUrl"');
			expect(text).toContain("https");
		}
	});

	test("agent.self-describing: every $ref resolves inside the document", () => {
		const all = refs(doc);
		expect(all.length).toBeGreaterThan(0);
		for (const ref of all) expect(resolvePointer(doc, ref)).toBeDefined();
	});

	test("agent.self-describing: openapi.json and guide.md need no token, the rest do", () => {
		const open = registry.filter((e) => e.auth === "none").map((e) => e.path);
		expect(open.sort()).toEqual(["/api/v1/guide.md", "/api/v1/openapi.json"]);
		for (const path of open) {
			const op = paths[path]?.get;
			expect(op?.security).toEqual([]);
		}
		expect(doc.security).toEqual([{ bearer: [] }]);
	});

	test("agent.self-describing: every example parses with its own schema", () => {
		for (const e of registry) {
			if (e.example.query && e.query)
				expect(e.query.safeParse(e.example.query).success).toBe(true);
			if (e.example.params && e.params)
				expect(e.params.safeParse(e.example.params).success).toBe(true);
			if (e.example.body !== undefined && e.body)
				expect(e.body.safeParse(e.example.body).success).toBe(true);
		}
		const exported = registry.find((e) => e.operationId === "export_csv");
		const view = exported?.example.query?.view;
		expect(ViewSchema.safeParse(JSON.parse(view ?? "null")).success).toBe(true);
	});
});

describe("agent guide", () => {
	test("agent.guide: the guide names every route, MCP tool and SQL view", () => {
		for (const e of registry) expect(guide).toContain(`${e.method} ${e.path}`);
		for (const tool of MCP_TOOLS) expect(guide).toContain(`\`${tool}\``);
		const views = [
			...viewsSql.matchAll(/CREATE OR REPLACE VIEW (agent\.\w+)/g),
		].map((m) => m[1]);
		expect(views.length).toBe(10);
		for (const v of views) expect(guide).toContain(`\`${v}\``);
	});

	test("agent.guide: the guide treats due and split as built, with an example each", () => {
		expect(guide).not.toContain("not_available_yet");
		expect(guide).toContain("/api/v1/due?country=GB");
		expect(guide).toContain("/api/v1/split?country=GB");
	});

	test("agent.guide: the worked View parses, and its /explore link is the same View", () => {
		const json = guide.match(/```json\n(\{"show":"groups"[\s\S]*?)\n```/)?.[1];
		const link = guide.match(/```text\n(\/explore\?[^\n]+)\n```/)?.[1];
		expect(json).toBeDefined();
		expect(link).toBeDefined();
		const view = ViewSchema.parse(JSON.parse(json ?? ""));
		const fromLink = ViewSchema.parse(
			defaultParseSearch((link ?? "").slice("/explore".length)),
		);
		expect(fromLink).toEqual(view);
		expect(QueryBody.safeParse({ link }).success).toBe(true);
	});

	test("agent.guide: every MCP example input in the guide parses", () => {
		const rows = [...guide.matchAll(/^\| `(\w+)` \| `(\{.*?\})`/gm)].map(
			(m) => [m[1], m[2]] as const,
		);
		expect(rows.map(([name]) => name).sort()).toEqual([...MCP_TOOLS].sort());
		for (const [name, input] of rows) {
			const parsed = JSON.parse(input ?? "");
			if (name === "query_prices")
				expect(ViewSchema.safeParse(parsed).success).toBe(true);
			else expect(typeof parsed).toBe("object");
		}
	});
});
