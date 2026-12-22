import { createFileRoute } from "@tanstack/react-router";

import { sessionSub } from "#/server/agent/shopper.server";
import { appAuth } from "#/server/auth.server";
import { pool } from "#/server/db.server";
import { webJobs } from "#/server/jobs.server";
import { ReceiptParams } from "#/server/receipts/api.server";
import { notFound } from "#/server/receipts/common.server";
import { submitReceipt } from "#/server/receipts/tiles.server";

/**
 * POST /api/receipts/{receiptId}/submit: queues `receipt.read` (202), or
 * 409 `same_photo` with the earlier Receipt's id (receipt.no-duplicates).
 */
export const Route = createFileRoute("/api/receipts/$receiptId/submit")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				appAuth.handleApi(request, async (user) => {
					const owner = sessionSub(user);
					const parsed = ReceiptParams.safeParse(params);
					if (!parsed.success) throw notFound();
					const result = await submitReceipt(
						pool.getDb(),
						webJobs,
						owner,
						parsed.data.receiptId,
					);
					if (result.status === "same_photo")
						return Response.json(
							{
								error: {
									code: "same_photo",
									message: "These photos were already sent as another Receipt.",
								},
								receiptId: result.receiptId,
							},
							{ status: 409 },
						);
					return Response.json({ status: "reading" }, { status: 202 });
				}),
		},
	},
});
