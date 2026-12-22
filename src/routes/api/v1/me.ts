import { createFileRoute } from "@tanstack/react-router";

import { agentApi } from "#/server/agent/api.server";

/** GET /api/v1/me: who the caller is and whether its token is linked (agent.token-required). */
export const Route = createFileRoute("/api/v1/me")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ user, shopper }) =>
					Response.json({
						username: user.username,
						via: user.via,
						linked: shopper.linked,
						ownData: shopper.ownData,
					}),
				),
		},
	},
});
