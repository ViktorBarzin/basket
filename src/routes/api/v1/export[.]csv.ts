import { createFileRoute } from "@tanstack/react-router";
import { readQuery } from "@viktorbarzin/runtime";

import { agentApi, parseKnownView } from "#/server/agent/api.server";
import { ExportQuery } from "#/server/agent/registry.server";
import { ViewError } from "#/server/explore/errors.server";
import { exportCsv, exportFilename } from "#/server/explore/export.server";
import { todayByCountry } from "#/server/explore/run-view.server";

/** GET /api/v1/export.csv?view=<View as JSON>: any View as a streamed CSV (explore.export). */
export const Route = createFileRoute("/api/v1/export.csv")({
	server: {
		handlers: {
			GET: ({ request }) =>
				agentApi(request, async ({ db, shopper }) => {
					const { view: text } = readQuery(request, ExportQuery);
					let raw: unknown;
					try {
						raw = JSON.parse(text);
					} catch {
						throw new ViewError(400, "invalid_view", "view: invalid JSON");
					}
					const view = await parseKnownView(db, raw);
					const stream = await exportCsv(db, shopper, view);
					const country =
						view.countries?.length === 1 ? view.countries[0] : "GB";
					const day = todayByCountry()[country ?? "GB"];
					return new Response(stream, {
						headers: {
							"content-type": "text/csv; charset=utf-8",
							"content-disposition": `attachment; filename="${exportFilename(view.show, day)}"`,
						},
					});
				}),
		},
	},
});
