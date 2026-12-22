import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import {
	agentApi,
	notAvailableYet,
	requireOwnData,
} from "#/server/agent/api.server";
import { CountryQuery } from "#/server/agent/registry.server";

/**
 * GET /api/v1/due: the linked Shopper's Due list (agent.tools). Needs a session or a linked token. Answers 501
 * not_available_yet until area 002 (receipts) lands and fills it in.
 */
export const Route = createFileRoute("/api/v1/due")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ shopper }) => {
					requireOwnData(shopper);
					readQuery(request, CountryQuery);
					throw notAvailableYet("The Due list");
				}),
		},
	},
});
