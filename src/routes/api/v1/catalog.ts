import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { agentApi } from "#/server/agent/api.server";
import { CountryQuery } from "#/server/agent/registry.server";
import { getCatalog } from "#/server/explore/catalog.server";

/** GET /api/v1/catalog: every key a View filter takes (agent.self-describing). */
export const Route = createFileRoute("/api/v1/catalog")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ db }) => {
					const { country } = readQuery(request, CountryQuery);
					return Response.json(
						await getCatalog(db, country ? { country } : {}),
					);
				}),
		},
	},
});
