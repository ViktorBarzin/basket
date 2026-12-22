import { createFileRoute } from "@tanstack/react-router";

import guide from "../../../../docs/agents.md?raw";

/** GET /api/v1/guide.md: the agent guide (agent.guide). No token: it holds no data. */
export const Route = createFileRoute("/api/v1/guide.md")({
	server: {
		handlers: {
			GET: () =>
				new Response(guide, {
					headers: { "content-type": "text/markdown; charset=utf-8" },
				}),
		},
	},
});
