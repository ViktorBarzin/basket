import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { agentApi, requireOwnData } from "#/server/agent/api.server";
import { CountryQuery } from "#/server/agent/registry.server";
import { getDueList } from "#/server/due/list.server";

/**
 * GET /api/v1/due: the linked Shopper's Due list (agent.tools). Needs a
 * session or a linked token. Read-only: it makes no Trip.
 */
export const Route = createFileRoute("/api/v1/due")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ db, shopper }) => {
					requireOwnData(shopper);
					const { country } = readQuery(request, CountryQuery);
					return Response.json(
						await getDueList(db, shopper.sub, { country, create: false }),
					);
				}),
		},
	},
});
