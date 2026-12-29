/**
 * Cutting a Receipt photo into tiles in the browser (research R1). A photo
 * taller than 1.5 times its width becomes vertical tiles that overlap by
 * 10%, so the print stays at full width; each tile is a JPEG at quality
 * 0.85 with its long edge at most 1568 px, the size Claude reads images at.
 * `tilePlan` is pure; `cutPhoto` needs a browser (createImageBitmap and a
 * canvas), which iPhone Safari has.
 */

export const MAX_EDGE = 1568;
export const TALL_RATIO = 1.5;
export const OVERLAP = 0.1;
export const JPEG_QUALITY = 0.85;

/** One tile: the source rectangle and the size it is drawn at. */
export interface TileRect {
	sx: number;
	sy: number;
	sw: number;
	sh: number;
	width: number;
	height: number;
}

function scaled(sw: number, sh: number): { width: number; height: number } {
	const scale = Math.min(1, MAX_EDGE / Math.max(sw, sh));
	return {
		width: Math.max(1, Math.round(sw * scale)),
		height: Math.max(1, Math.round(sh * scale)),
	};
}

/** The tiles of a `width` by `height` photo, top to bottom. */
export function tilePlan(width: number, height: number): TileRect[] {
	if (width <= 0 || height <= 0) return [];
	if (height <= width * TALL_RATIO)
		return [{ sx: 0, sy: 0, sw: width, sh: height, ...scaled(width, height) }];
	const sh = Math.floor(width * TALL_RATIO);
	const step = Math.floor(sh * (1 - OVERLAP));
	const count = Math.ceil((height - sh) / step) + 1;
	const tiles: TileRect[] = [];
	for (let i = 0; i < count; i++) {
		// The last tile ends at the bottom edge, so it overlaps more, never less.
		const sy = Math.min(i * step, height - sh);
		tiles.push({ sx: 0, sy, sw: width, sh, ...scaled(width, sh) });
	}
	return tiles;
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
	try {
		return await createImageBitmap(file, { imageOrientation: "from-image" });
	} catch {
		// Older Safari: an <img> decodes what createImageBitmap refuses.
		const url = URL.createObjectURL(file);
		try {
			const img = new Image();
			img.src = url;
			await img.decode();
			return img;
		} finally {
			URL.revokeObjectURL(url);
		}
	}
}

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) =>
				blob ? resolve(blob) : reject(new Error("the photo could not be cut")),
			"image/jpeg",
			JPEG_QUALITY,
		),
	);
}

/** The photo's tiles as JPEG blobs, top to bottom. */
export async function cutPhoto(file: Blob): Promise<Blob[]> {
	const image = await decode(file);
	const width = "naturalWidth" in image ? image.naturalWidth : image.width;
	const height = "naturalHeight" in image ? image.naturalHeight : image.height;
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("this browser cannot draw the photo");
	const out: Blob[] = [];
	for (const t of tilePlan(width, height)) {
		canvas.width = t.width;
		canvas.height = t.height;
		// The JPEG matte under transparent pixels, the same in light and dark
		// mode: these are pixels sent to the reader, not a colour on the page.
		ctx.fillStyle = "white";
		ctx.fillRect(0, 0, t.width, t.height);
		ctx.drawImage(image, t.sx, t.sy, t.sw, t.sh, 0, 0, t.width, t.height);
		out.push(await toJpeg(canvas));
	}
	if ("close" in image) image.close();
	return out;
}
