/**
 * Every `/api/v1` route in one table (agent.self-describing; research R10):
 * method, path, the MCP tool name where one exists, a summary, the input
 * and output zod schemas and one example. `openapi.server.ts` builds the
 * OpenAPI document from it, the MCP tools reuse its schemas, and a test
 * checks it against the route tree, so it cannot fall behind the code.
 */
import { z } from "zod";

import { ViewAnswer } from "#/lib/explore-rows";
import { CountryCode, Slug, ViewSchema } from "#/lib/view";
import { Catalog } from "../explore/catalog.server";
import { TypeDetail } from "../explore/history.server";
import { SearchAnswer } from "../explore/search.server";

export type Auth = "none" | "token" | "linked";

export interface RouteEntry {
	method: "GET" | "POST";
	/** OpenAPI path, with `{param}` for path parameters. */
	path: string;
	/** The MCP tool's name where the route has one. */
	operationId: string;
	summary: string;
	auth: Auth;
	query?: z.ZodObject;
	params?: z.ZodObject;
	body?: z.ZodType;
	/** A JSON answer's schema, or the media type of a non-JSON one. */
	output: z.ZodType | "text/csv" | "text/markdown" | "application/json";
	example: {
		query?: Record<string, string>;
		params?: Record<string, string>;
		body?: unknown;
	};
}

export const CountryQuery = z.object({
	country: CountryCode.optional().describe("GB or BG; absent: both."),
});

export const SearchQuery = z.object({
	q: z
		.string()
		.min(1)
		.max(80)
		.describe("Text in a Product or Product type name, Bulgarian or English."),
	country: CountryCode.optional(),
	limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const LinkQuery = z.object({
	link: z
		.string()
		.max(4000)
		.describe("A Basket /explore link a Shopper copied; replayed as its View."),
});

export const QueryBody = z.union([
	z.strictObject({ link: LinkQuery.shape.link }),
	ViewSchema,
]);

export const ExportQuery = z.object({
	view: z
		.string()
		.max(4000)
		.describe("The View as JSON, the same object POST /api/v1/query takes."),
});

export const TypeParams = z.object({ slug: Slug });
export const TypeQuery = z.object({
	country: CountryCode,
	days: z.coerce.number().int().min(7).max(365).optional(),
});

export const Me = z.object({
	username: z.string(),
	via: z.enum(["session", "token", "dev", "cloud"]),
	linked: z.boolean().describe("A token linked to a Shopper."),
	ownData: z
		.boolean()
		.describe("Can read per-Shopper data: a session, or a linked token."),
});

export const AgentLinkBody = z.object({
	code: z
		.string()
		.min(1)
		.max(20)
		.describe("The code the Shopper made on /agents."),
});
export const AgentLinked = z.object({
	linked: z.literal(true),
	shopperUsername: z.string().nullable(),
});

export const SourcesAnswer = z.object({
	sources: z.array(
		z.object({
			slug: z.string(),
			chain: z.string().nullable(),
			country: z.string(),
			kind: z.string(),
			status: z.string(),
			lastGoodRunAt: z.string().nullable(),
			lastOutcome: z.string().nullable(),
			lastRunAt: z.string().nullable(),
			stopReason: z.string().nullable(),
		}),
	),
});

/** The Due list (002) and Split (003) answers; their areas define the fields. */
export const PerShopperAnswer = z.looseObject({});

const QUESTION_4 = {
	show: "groups",
	countries: ["GB"],
	categories: ["dairy-eggs"],
	kinds: ["promo"],
	when: { from: "2026-12-15", to: "2026-12-21" },
	groupBy: ["chain"],
	sort: [{ by: "min", dir: "asc" }],
};

export const registry: readonly RouteEntry[] = [
	{
		method: "GET",
		path: "/api/v1/openapi.json",
		operationId: "get_openapi",
		summary: "This document. Needs no token.",
		auth: "none",
		output: "application/json",
		example: {},
	},
	{
		method: "GET",
		path: "/api/v1/guide.md",
		operationId: "get_guide",
		summary:
			"The agent guide, with a worked example per route, tool and SQL view. Needs no token.",
		auth: "none",
		output: "text/markdown",
		example: {},
	},
	{
		method: "GET",
		path: "/api/v1/me",
		operationId: "get_me",
		summary: "Who the token is, and whether it is linked to a Shopper.",
		auth: "token",
		output: Me,
		example: {},
	},
	{
		method: "POST",
		path: "/api/v1/agent-link",
		operationId: "link_agent",
		summary:
			"Links this token's agent to the Shopper who made the code on /agents. Tokens only; codes last 10 minutes and work once.",
		auth: "token",
		body: AgentLinkBody,
		output: AgentLinked,
		example: { body: { code: "7KQ4MZ2D" } },
	},
	{
		method: "GET",
		path: "/api/v1/catalog",
		operationId: "get_catalog",
		summary:
			"Every key a View filter takes: Countries, Chain keys, Category slugs, Sources, kinds, fields and sort keys.",
		auth: "token",
		query: CountryQuery,
		output: Catalog,
		example: { query: { country: "GB" } },
	},
	{
		method: "GET",
		path: "/api/v1/search",
		operationId: "search_products",
		summary: "Products and Product types by name, in Bulgarian or English.",
		auth: "token",
		query: SearchQuery,
		output: SearchAnswer,
		example: { query: { q: "butter", country: "GB" } },
	},
	{
		method: "POST",
		path: "/api/v1/query",
		operationId: "query_prices",
		summary:
			"Answers a View: the Price index, Prices, groups or a pivot. The body is a View, or {link} with an /explore link.",
		auth: "token",
		body: QueryBody,
		output: ViewAnswer,
		example: { body: QUESTION_4 },
	},
	{
		method: "GET",
		path: "/api/v1/export.csv",
		operationId: "export_csv",
		summary: "Any View as a streamed CSV file.",
		auth: "token",
		query: ExportQuery,
		output: "text/csv",
		example: { query: { view: JSON.stringify(QUESTION_4) } },
	},
	{
		method: "GET",
		path: "/api/v1/types/{slug}",
		operationId: "get_type",
		summary:
			"One Product type across Chains: current Prices by unit price, the ones outside its size band, and each Chain's daily price history.",
		auth: "token",
		params: TypeParams,
		query: TypeQuery,
		output: TypeDetail,
		example: {
			params: { slug: "semi-skimmed-milk-2-pints" },
			query: { country: "GB", days: "90" },
		},
	},
	{
		method: "GET",
		path: "/api/v1/sources",
		operationId: "list_sources",
		summary:
			"Every price Source with its status, last good run and last stop reason.",
		auth: "token",
		query: CountryQuery,
		output: SourcesAnswer,
		example: { query: { country: "BG" } },
	},
	{
		method: "GET",
		path: "/api/v1/due",
		operationId: "get_due_list",
		summary:
			"The linked Shopper's Due list for a Country. Needs a linked token. Not available until the receipts area lands.",
		auth: "linked",
		query: CountryQuery,
		output: PerShopperAnswer,
		example: { query: { country: "GB" } },
	},
	{
		method: "GET",
		path: "/api/v1/split",
		operationId: "get_split",
		summary:
			"The linked Shopper's Split for the open Trip of a Country, without saving it. Needs a linked token. Not available until the split area lands.",
		auth: "linked",
		query: CountryQuery,
		output: PerShopperAnswer,
		example: { query: { country: "GB" } },
	},
];

export function entry(operationId: string): RouteEntry {
	const found = registry.find((r) => r.operationId === operationId);
	if (!found) throw new Error(`no registry entry ${operationId}`);
	return found;
}
