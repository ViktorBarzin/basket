/**
 * The MCP server behind `/api/mcp` (agent.tools; contracts/mcp.md, research
 * R11): one new server per request, bound to the caller's Shopper, with
 * read-only tools whose schemas are the `/api/v1` registry's. Stateless:
 * nothing is kept between requests.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { ViewAnswer } from "#/lib/explore-rows";
import { ViewObject, viewShape } from "#/lib/view";
import type { Db } from "../db.server";
import { getDueList } from "../due/list.server";
import { serviceInfo } from "../env.server";
import { Catalog, getCatalog } from "../explore/catalog.server";
import { ViewError } from "../explore/errors.server";
import { runView } from "../explore/run-view.server";
import { SearchAnswer, searchCatalog } from "../explore/search.server";
import { splitForCountry } from "../split/split.server";
import { parseKnownView, requireOwnData } from "./api.server";
import {
	CountryQuery,
	DueListAnswer,
	entry,
	SearchQuery,
	SplitAnswer,
} from "./registry.server";
import type { Shopper } from "./shopper.server";

export const MCP_INSTRUCTIONS =
	"Basket compares grocery prices in the UK and Bulgaria. Call get_catalog first for valid chain, category and source keys. Prices are never compared across Countries. Read /api/v1/guide.md for worked examples.";

/** get_price_index takes the View's index keys only; `show` is fixed to index. */
export const IndexInput = z
	.strictObject({
		countries: viewShape.countries.unwrap().length(1),
		chains: viewShape.chains,
		stores: viewShape.stores,
		categories: viewShape.categories,
		day: viewShape.day,
		cards: viewShape.cards,
		minCoverage: viewShape.minCoverage,
		sort: viewShape.sort,
		pageSize: viewShape.pageSize,
		cursor: viewShape.cursor,
	})
	.describe("A View with show fixed to index: exactly one Country.");

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

function ok(value: Record<string, unknown>): CallToolResult {
	return {
		structuredContent: value,
		content: [{ type: "text", text: JSON.stringify(value) }],
	};
}

function failed(err: unknown): CallToolResult {
	if (!(err instanceof ViewError)) throw err;
	const body = {
		error: {
			code: err.code,
			message: err.message,
			...(err.details ? { details: err.details } : {}),
			...(err.extra ?? {}),
		},
	};
	return {
		isError: true,
		content: [{ type: "text", text: JSON.stringify(body) }],
	};
}

async function attempt(
	fn: () => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
	try {
		return ok(await fn());
	} catch (err) {
		return failed(err);
	}
}

/** The six tools, by name, for the guide test and tools/list. */
export const MCP_TOOLS = [
	"get_catalog",
	"search_products",
	"query_prices",
	"get_price_index",
	"get_due_list",
	"get_split",
] as const;

export function buildMcpServer(db: Db, shopper: Shopper): McpServer {
	const server = new McpServer(
		{ name: "basket", version: serviceInfo().version },
		{ instructions: MCP_INSTRUCTIONS },
	);
	server.registerTool(
		"get_catalog",
		{
			title: "Catalog",
			description: entry("get_catalog").summary,
			inputSchema: CountryQuery,
			outputSchema: Catalog,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(() =>
				getCatalog(db, input.country ? { country: input.country } : {}),
			),
	);
	server.registerTool(
		"search_products",
		{
			title: "Search Products",
			description: entry("search_products").summary,
			inputSchema: SearchQuery,
			outputSchema: SearchAnswer,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(() =>
				searchCatalog(db, {
					q: input.q,
					...(input.country ? { country: input.country } : {}),
					...(input.limit ? { limit: input.limit } : {}),
				}),
			),
	);
	server.registerTool(
		"query_prices",
		{
			title: "Query Prices",
			description: `${entry("query_prices").summary} Same as POST /api/v1/query.`,
			inputSchema: ViewObject,
			outputSchema: ViewAnswer,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(async () =>
				runView(db, shopper, await parseKnownView(db, input)),
			),
	);
	server.registerTool(
		"get_price_index",
		{
			title: "Price index",
			description:
				"Each Chain's Price index per Category for one Country and day: like-for-like totals, coverage, rank and the cheapest Chain. cards: true uses the Card prices of the linked Shopper's Loyalty cards.",
			inputSchema: IndexInput,
			outputSchema: ViewAnswer,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(async () =>
				runView(
					db,
					shopper,
					await parseKnownView(db, { ...input, show: "index" }),
				),
			),
	);
	server.registerTool(
		"get_due_list",
		{
			title: "Due list",
			description: entry("get_due_list").summary,
			inputSchema: CountryQuery,
			outputSchema: DueListAnswer,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(async () => {
				requireOwnData(shopper);
				const list = await getDueList(db, shopper.sub, {
					country: input.country,
					create: false,
				});
				return { ...list };
			}),
	);
	server.registerTool(
		"get_split",
		{
			title: "Split",
			description: entry("get_split").summary,
			inputSchema: CountryQuery,
			outputSchema: SplitAnswer,
			annotations: READ_ONLY,
		},
		(input) =>
			attempt(async () => {
				requireOwnData(shopper);
				const view = await splitForCountry(db, shopper.sub, {
					country: input.country,
				});
				return { ...view };
			}),
	);
	return server;
}
