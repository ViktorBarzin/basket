import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { agentApi } from "#/server/agent/api.server";
import { SearchQuery } from "#/server/agent/registry.server";
import { searchCatalog } from "#/server/explore/search.server";

/** GET /api/v1/search: Products and Product types by name, Bulgarian or English (explore.search). */
export const Route = createFileRoute("/api/v1/search")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ db }) => {
					const { q, country, limit } = readQuery(request, SearchQuery);
					return Response.json(
						await searchCatalog(db, {
							q,
							...(country ? { country } : {}),
							...(limit ? { limit } : {}),
						}),
					);
				}),
		},
	},
});
