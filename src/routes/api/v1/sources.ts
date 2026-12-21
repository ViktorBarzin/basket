import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";
import { z } from "zod";

import { appAuth } from "#/server/auth.server";
import { listSourceStatuses } from "#/server/collect/status.server";
import { pool } from "#/server/db.server";

const query = z.object({ country: z.enum(["GB", "BG"]).optional() });

/**
 * GET /api/v1/sources: every price Source with its status, last good run and
 * last stop reason (fresh.source-status-visible), for agents and scripts.
 * Bearer tokens work here; the UI uses server functions.
 */
export const Route = createFileRoute("/api/v1/sources")({
	server: {
		handlers: {
			GET: ({ request }) =>
				appAuth.handleApi(request, async () => {
					const { country } = readQuery(request, query);
					const sources = await listSourceStatuses(pool.getDb(), {
						...(country ? { country } : {}),
					});
					return Response.json({
						sources: sources.map((s) => ({
							slug: s.slug,
							chain: s.chain,
							country: s.country,
							kind: s.kind,
							status: s.status,
							lastGoodRunAt: s.lastGoodRunAt?.toISOString() ?? null,
							lastOutcome: s.lastOutcome,
							lastRunAt: s.lastRunAt?.toISOString() ?? null,
							stopReason: s.stopReason,
						})),
					});
				}),
		},
	},
});
