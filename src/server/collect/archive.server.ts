/**
 * The archive on the App's Bucket (research R14): gov ZIPs under `kzp/`,
 * leaflet PDFs under `leaflets/`. With no Bucket every call throws
 * ArchiveUnavailable, so an archiving Source ends `failed` with
 * `archive_unavailable`.
 */
import { createHash } from "node:crypto";

import { type Bucket, bucket, getStream, putStream } from "../bucket.server";
import type { Archive, ArchivedObject } from "../sources/types.server";
import { ArchiveUnavailable } from "./errors.server";

export interface RunArchive extends Archive {
	/** The last key written in this run, for `run.archive_key`. */
	lastKey(): string | null;
}

export function sha256Hex(body: Uint8Array): string {
	return createHash("sha256").update(body).digest("hex");
}

export function createArchive(target: Bucket | null = bucket()): RunArchive {
	let last: string | null = null;
	return {
		async put(key, body, contentType): Promise<ArchivedObject> {
			if (target === null) throw new ArchiveUnavailable();
			await putStream(target, key, body, contentType);
			last = key;
			return { key, bytes: body.byteLength, sha256: sha256Hex(body) };
		},
		async get(key) {
			if (target === null) throw new ArchiveUnavailable();
			const found = await getStream(target, key);
			if (found === null) return null;
			return new Uint8Array(await new Response(found.body).arrayBuffer());
		},
		lastKey: () => last,
	};
}

/** An in-memory archive, for tests and fixture runs. */
export function memoryArchive(
	store: Map<string, Uint8Array> = new Map(),
): RunArchive & { store: Map<string, Uint8Array> } {
	let last: string | null = null;
	return {
		store,
		async put(key, body) {
			store.set(key, body);
			last = key;
			return { key, bytes: body.byteLength, sha256: sha256Hex(body) };
		},
		async get(key) {
			return store.get(key) ?? null;
		},
		lastKey: () => last,
	};
}
