import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { agentApi, requireOwnData } from "#/server/agent/api.server";
import { CountryQuery } from "#/server/agent/registry.server";
import { splitForCountry } from "#/server/split/split.server";

/**
 * GET /api/v1/split: the linked Shopper's Split of the Due list for a
 * Country (agent.tools). Needs a session or a linked token. Read-only: it
 * makes no Trip and keeps no snapshot.
 */
export const Route = createFileRoute("/api/v1/split")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ db, shopper }) => {
					requireOwnData(shopper);
					const { country } = readQuery(request, CountryQuery);
					return Response.json(
						await splitForCountry(db, shopper.sub, { country }),
					);
				}),
		},
	},
});
