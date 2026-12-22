import { createFileRoute } from "@tanstack/react-router";
import { ApiError, readQuery } from "@viktorbarzin/runtime";

import { agentApi } from "#/server/agent/api.server";
import { TypeParams, TypeQuery } from "#/server/agent/registry.server";
import { typeDetail } from "#/server/explore/history.server";

/** GET /api/v1/types/{slug}: one Product type across Chains with its history (explore.product-type-page). */
export const Route = createFileRoute("/api/v1/types/$slug")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				agentApi(request, async ({ db, shopper }) => {
					const parsed = TypeParams.safeParse(params);
					if (!parsed.success)
						throw new ApiError(404, "not_found", "no such Product type");
					const { country, days } = readQuery(request, TypeQuery);
					const detail = await typeDetail(db, shopper, {
						slug: parsed.data.slug,
						country,
						days: days ?? 90,
					});
					if (!detail)
						throw new ApiError(404, "not_found", "no such Product type");
					return Response.json(detail);
				}),
		},
	},
});
