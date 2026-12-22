/**
 * The OpenAPI 3.1 document for `/api/v1` (agent.self-describing; research
 * R10), built from the registry with zod's own `z.toJSONSchema`. OpenAPI
 * 3.1 uses JSON Schema 2020-12, zod's default target. The View and its
 * answer are `components.schemas` entries referenced by `$ref`.
 */
import { z } from "zod";

import { ViewAnswer } from "#/lib/explore-rows";
import { ViewSchema } from "#/lib/view";
import { serviceInfo } from "../env.server";
import { type RouteEntry, registry } from "./registry.server";

type Json = Record<string, unknown>;

function schemaOf(schema: z.ZodType, io: "input" | "output"): Json {
	const { $schema: _, ...rest } = z.toJSONSchema(schema, {
		io,
		unrepresentable: "any",
	}) as Json;
	return rest;
}

const REFS = new Map<z.ZodType, string>([
	[ViewSchema, "#/components/schemas/View"],
	[ViewAnswer, "#/components/schemas/ViewAnswer"],
]);

function bodySchema(schema: z.ZodType, io: "input" | "output"): Json {
	const ref = REFS.get(schema);
	if (ref) return { $ref: ref };
	if (schema instanceof z.ZodUnion)
		return {
			anyOf: (schema.options as z.ZodType[]).map((o) => bodySchema(o, io)),
		};
	return schemaOf(schema, io);
}

function parameters(entry: RouteEntry): Json[] {
	const out: Json[] = [];
	const add = (where: "query" | "path", shape: z.ZodObject | undefined) => {
		if (!shape) return;
		const json = schemaOf(shape, "input") as {
			properties?: Record<string, Json>;
			required?: string[];
		};
		for (const [name, prop] of Object.entries(json.properties ?? {}))
			out.push({
				name,
				in: where,
				required: where === "path" || (json.required ?? []).includes(name),
				...(typeof prop.description === "string"
					? { description: prop.description }
					: {}),
				schema: prop,
				...(entry.example[where === "path" ? "params" : "query"]?.[name] !==
				undefined
					? {
							example:
								entry.example[where === "path" ? "params" : "query"]?.[name],
						}
					: {}),
			});
	};
	add("path", entry.params);
	add("query", entry.query);
	return out;
}

const ERRORS: Record<string, string> = {
	"400":
		"invalid_view, invalid_link, bad_cursor or link_code_invalid; details holds the zod issues.",
	"401": "unauthorized: no token, or a bad one.",
	"403": "access_pending: signed in, but not a member.",
	"409":
		"agent_not_linked: a per-Shopper route with an unlinked token; steps say how to link.",
	"422": "view_too_large (narrow the View) or validation_error.",
	"501": "not_available_yet: the area behind this route has not landed.",
};

const ErrorEnvelope = {
	type: "object",
	properties: {
		error: {
			type: "object",
			properties: {
				code: { type: "string" },
				message: { type: "string" },
				details: {
					type: "array",
					items: {
						type: "object",
						properties: {
							path: { type: "string" },
							message: { type: "string" },
						},
					},
				},
				steps: { type: "array", items: { type: "string" } },
			},
			required: ["code", "message"],
		},
	},
	required: ["error"],
};

function operation(entry: RouteEntry): Json {
	const okContent =
		typeof entry.output === "string"
			? { [entry.output]: { schema: { type: "string" } } }
			: { "application/json": { schema: bodySchema(entry.output, "output") } };
	const errors = Object.fromEntries(
		Object.entries(ERRORS)
			.filter(([status]) => entry.auth !== "none" || status === "400")
			.map(([status, description]) => [
				status,
				{
					description,
					content: {
						"application/json": {
							schema: { $ref: "#/components/schemas/Error" },
						},
					},
				},
			]),
	);
	return {
		operationId: entry.operationId,
		summary: entry.summary,
		...(entry.auth === "none" ? { security: [] } : {}),
		parameters: parameters(entry),
		...(entry.body
			? {
					requestBody: {
						required: true,
						content: {
							"application/json": {
								schema: bodySchema(entry.body, "input"),
								...(entry.example.body !== undefined
									? { example: entry.example.body }
									: {}),
							},
						},
					},
				}
			: {}),
		responses: { "200": { description: "OK", content: okContent }, ...errors },
	};
}

export function openApiDocument(origin: string): Json {
	const paths: Record<string, Json> = {};
	for (const entry of registry) {
		const path = paths[entry.path] ?? {};
		path[entry.method.toLowerCase()] = operation(entry);
		paths[entry.path] = path;
	}
	return {
		openapi: "3.1.0",
		info: {
			title: "Basket",
			version: serviceInfo().version,
			description: [
				"Basket compares grocery prices in the UK and Bulgaria. Prices are never compared across Countries.",
				"Start with GET /api/v1/catalog for valid keys, then POST /api/v1/query with a View.",
				"Read /api/v1/guide.md for worked examples. MCP tools are at /api/mcp.",
			].join("\n"),
		},
		servers: [{ url: origin }],
		security: [{ bearer: [] }],
		paths,
		components: {
			securitySchemes: {
				bearer: {
					type: "http",
					scheme: "bearer",
					bearerFormat: "JWT",
					description:
						"An Authentik access token for a service account in the Basket Agents group: POST the client_credentials grant with username and the account's app password to https://authentik.viktorbarzin.me/application/o/token/ (scope openid profile). Tokens last 15 minutes. See /api/v1/guide.md.",
				},
			},
			schemas: {
				View: schemaOf(ViewSchema, "input"),
				ViewAnswer: schemaOf(ViewAnswer, "output"),
				Error: ErrorEnvelope,
			},
		},
	};
}
