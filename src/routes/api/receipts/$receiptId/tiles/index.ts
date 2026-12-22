import { createFileRoute } from "@tanstack/react-router";
import { ApiError, keepRequestOpen } from "@viktorbarzin/runtime";

import { sessionSub } from "#/server/agent/shopper.server";
import { appAuth } from "#/server/auth.server";
import { bucket } from "#/server/bucket.server";
import { pool } from "#/server/db.server";
import { ReceiptParams, readTileHeaders } from "#/server/receipts/api.server";
import { notFound } from "#/server/receipts/common.server";
import { putTile } from "#/server/receipts/tiles.server";

/**
 * POST /api/receipts/{receiptId}/tiles: one JPEG tile as the raw body,
 * streamed into the bucket (receipt.photo-upload, receipt.keeps-photo).
 */
export const Route = createFileRoute("/api/receipts/$receiptId/tiles/")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				appAuth.handleApi(request, async (user) => {
					const owner = sessionSub(user);
					const parsed = ReceiptParams.safeParse(params);
					if (!parsed.success) throw notFound();
					const tile = readTileHeaders(request);
					const files = bucket();
					if (!files || !request.body)
						throw new ApiError(
							files ? 400 : 503,
							files ? "invalid_request" : "no_bucket",
							files ? "the tile is empty" : "no bucket is set up",
						);
					keepRequestOpen(request);
					const stored = await putTile(
						pool.getDb(),
						files,
						owner,
						parsed.data.receiptId,
						tile,
						request.body,
					);
					return Response.json(stored, { status: 201 });
				}),
		},
	},
});
