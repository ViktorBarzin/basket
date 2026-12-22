import { createFileRoute } from "@tanstack/react-router";

import { sessionSub } from "#/server/agent/shopper.server";
import { appAuth } from "#/server/auth.server";
import { pool } from "#/server/db.server";
import { createReceipt } from "#/server/receipts/tiles.server";

/** POST /api/receipts: a new Receipt, `uploading` (contracts/ui.md, receipt.photo-upload). */
export const Route = createFileRoute("/api/receipts/")({
	server: {
		handlers: {
			POST: ({ request }) =>
				appAuth.handleApi(request, async (user) =>
					Response.json(await createReceipt(pool.getDb(), sessionSub(user)), {
						status: 201,
					}),
				),
		},
	},
});
