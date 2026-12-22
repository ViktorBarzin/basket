import { createFileRoute } from "@tanstack/react-router";
import { ApiError } from "@viktorbarzin/runtime";

import { sessionSub } from "#/server/agent/shopper.server";
import { appAuth } from "#/server/auth.server";
import { bucket } from "#/server/bucket.server";
import { pool } from "#/server/db.server";
import { TileParams } from "#/server/receipts/api.server";
import { notFound } from "#/server/receipts/common.server";
import { getTile } from "#/server/receipts/tiles.server";

/** GET /api/receipts/{receiptId}/tiles/{position}: the JPEG, streamed; 404 unless the caller owns it. */
export const Route = createFileRoute(
	"/api/receipts/$receiptId/tiles/$position",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				appAuth.handleApi(request, async (user) => {
					const owner = sessionSub(user);
					const parsed = TileParams.safeParse(params);
					if (!parsed.success) throw notFound("tile");
					const files = bucket();
					if (!files)
						throw new ApiError(503, "no_bucket", "no bucket is set up");
					const found = await getTile(
						pool.getDb(),
						files,
						owner,
						parsed.data.receiptId,
						parsed.data.position,
					);
					if (!found) throw notFound("tile");
					return new Response(found.body, {
						headers: {
							"content-type": "image/jpeg",
							"cache-control": "private, max-age=86400",
							...(found.contentLength === null
								? {}
								: { "content-length": String(found.contentLength) }),
						},
					});
				}),
		},
	},
});
