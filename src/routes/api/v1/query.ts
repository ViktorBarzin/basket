import { createFileRoute } from "@tanstack/react-router";

import {
	agentApi,
	parseView,
	readBody,
	requireKnownKeys,
	viewFromLink,
} from "#/server/agent/api.server";
import { runView } from "#/server/explore/run-view.server";

/**
 * POST /api/v1/query: answers a View, or `{link}` with an /explore link a
 * Shopper pasted, with the same `runView` the browser uses
 * (agent.same-queries).
 */
export const Route = createFileRoute("/api/v1/query")({
	server: {
		handlers: {
			POST: ({ request }) =>
				agentApi(request, async ({ db, shopper }) => {
					const body = await readBody(request);
					const view =
						typeof body === "object" &&
						body !== null &&
						"link" in body &&
						typeof body.link === "string"
							? viewFromLink(body.link, request)
							: parseView(body);
					return Response.json(
						await runView(db, shopper, await requireKnownKeys(db, view)),
					);
				}),
		},
	},
});
