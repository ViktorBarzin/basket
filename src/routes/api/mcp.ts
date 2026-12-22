import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createFileRoute } from "@tanstack/react-router";

import { agentApi } from "#/server/agent/api.server";
import { buildMcpServer } from "#/server/agent/mcp.server";

/**
 * /api/mcp: the MCP tool connection (agent.tools; contracts/mcp.md).
 * Stateless Streamable HTTP with JSON answers: each request gets a new
 * server bound to the caller's Shopper and a new transport, and nothing is
 * kept between requests. GET (a server-sent stream) and DELETE (ending a
 * session) answer 405: a stateless server has neither, and the MCP
 * transport spec allows 405 for both.
 */
function handle({ request }: { request: Request }): Promise<Response> {
	return agentApi(request, async ({ db, shopper }) => {
		const server = buildMcpServer(db, shopper);
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true,
		});
		await server.connect(transport);
		try {
			return await transport.handleRequest(request);
		} finally {
			await server.close();
		}
	});
}

function notAllowed(): Response {
	return Response.json(
		{
			jsonrpc: "2.0",
			error: { code: -32000, message: "Method not allowed: POST only." },
			id: null,
		},
		{ status: 405, headers: { allow: "POST" } },
	);
}

export const Route = createFileRoute("/api/mcp")({
	server: { handlers: { POST: handle, GET: notAllowed, DELETE: notAllowed } },
});
