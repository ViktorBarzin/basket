/**
 * Schemas for the `/api/receipts` routes (contracts/ui.md "/api routes").
 * A tile is one JPEG as the raw request body, at most 5 MiB, with its place
 * on the paper in `x-tile-position`.
 */
import { ApiError } from "@viktorbarzin/runtime";
import { z } from "zod";

export const MAX_TILE_BYTES = 5 * 1024 * 1024;
/** A long Receipt photographed in several photos still fits. */
export const MAX_TILES = 40;

export const TileHeaders = z.object({
	"x-tile-position": z.coerce
		.number()
		.int()
		.min(0)
		.max(MAX_TILES - 1),
	"content-length": z.coerce.number().int().min(0).optional(),
});

export const ReceiptParams = z.object({ receiptId: z.uuid() });
export const TileParams = z.object({
	receiptId: z.uuid(),
	position: z.coerce
		.number()
		.int()
		.min(0)
		.max(MAX_TILES - 1),
});

export interface TileRequest {
	position: number;
	declaredBytes: number | null;
}

/** The tile headers, or 415 for a body that is not a JPEG and 400 for a bad position. */
export function readTileHeaders(request: Request): TileRequest {
	const type = request.headers.get("content-type") ?? "";
	if (type.split(";")[0]?.trim().toLowerCase() !== "image/jpeg")
		throw new ApiError(
			415,
			"unsupported_media_type",
			"a tile must be sent as image/jpeg",
		);
	const parsed = TileHeaders.safeParse({
		"x-tile-position": request.headers.get("x-tile-position") ?? undefined,
		"content-length": request.headers.get("content-length") ?? undefined,
	});
	if (!parsed.success)
		throw new ApiError(
			400,
			"invalid_request",
			`x-tile-position must be a whole number from 0 to ${MAX_TILES - 1}`,
		);
	return {
		position: parsed.data["x-tile-position"],
		declaredBytes: parsed.data["content-length"] ?? null,
	};
}
