import { createFileRoute } from "@tanstack/react-router";

import { openApiDocument } from "#/server/agent/openapi.server";

/** GET /api/v1/openapi.json: the OpenAPI 3.1 document (agent.self-describing). No token: it holds no data. */
export const Route = createFileRoute("/api/v1/openapi.json")({
	server: {
		handlers: {
			GET: ({ request }) =>
				Response.json(openApiDocument(new URL(request.url).origin), {
					headers: { "cache-control": "no-cache" },
				}),
		},
	},
});
