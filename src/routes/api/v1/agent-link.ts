import { createFileRoute } from "@tanstack/react-router";
import { ApiError, readJson } from "@viktorbarzin/runtime";

import { agentApi } from "#/server/agent/api.server";
import { AgentLinkBody } from "#/server/agent/registry.server";
import { ownSub, redeemLinkCode } from "#/server/agent/shopper.server";

/**
 * POST /api/v1/agent-link: an agent's token sends the Shopper's one-time
 * code and is linked to that Shopper (agent.token-required). Tokens only: a
 * browser session is already its own Shopper.
 */
export const Route = createFileRoute("/api/v1/agent-link")({
	server: {
		handlers: {
			POST: ({ request }) =>
				agentApi(request, async ({ user, db }) => {
					if (user.via !== "token")
						throw new ApiError(
							400,
							"token_only",
							"Only an agent's bearer token links to a Shopper.",
						);
					const { code } = await readJson(request, AgentLinkBody);
					await redeemLinkCode(
						db,
						{ sub: ownSub(user), username: user.username },
						code,
					);
					return Response.json({ linked: true, shopperUsername: null });
				}),
		},
	},
});
