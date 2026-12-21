/**
 * The fixture transport: answers a Source's requests from saved responses in
 * its adapter's fixtures/ folder, so tests and `bun run collect --fixtures`
 * send no live request. The adapter's `fixtureKey` maps a request to a file;
 * an unknown request answers 404, and `forcedStatus` (`--fixture-status 403`)
 * answers that status to every request. `zip` (`--zip <path>`) answers every
 * request for a `.zip` URL with that local file.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

import type { HttpRequest, HttpResponse } from "../sources/types.server";
import type { TransportFn } from "./http.server";

const CONTENT_TYPES: Record<string, string> = {
	".json": "application/json",
	".html": "text/html; charset=utf-8",
	".xml": "application/xml",
	".csv": "text/csv; charset=utf-8",
	".zip": "application/zip",
	".pdf": "application/pdf",
	".txt": "text/plain; charset=utf-8",
};

/** Where adapters keep fixtures: src/server/sources under the working directory. */
export function fixturesRoot(cwd = process.cwd()): string {
	return resolve(cwd, "src/server/sources");
}

/** The fixtures/ folder of one adapter. */
export function fixturesDir(slug: string, root = fixturesRoot()): string {
	return join(root, slug, "fixtures");
}

export function fixtureTransport(opts: {
	dir: string;
	key: (req: HttpRequest) => string | null;
	forcedStatus?: number;
	zip?: string;
}): TransportFn {
	const dir = resolve(opts.dir);
	return async (req): Promise<HttpResponse> => {
		if (opts.forcedStatus !== undefined)
			return { status: opts.forcedStatus, body: new Uint8Array(), headers: {} };
		if (opts.zip !== undefined && new URL(req.url).pathname.endsWith(".zip"))
			return {
				status: 200,
				body: new Uint8Array(await readFile(opts.zip)),
				headers: { "content-type": "application/zip" },
			};
		const name = opts.key(req);
		const path = name === null ? null : resolve(dir, name);
		if (path === null || !path.startsWith(dir + sep) || !existsSync(path))
			return {
				status: 404,
				body: new TextEncoder().encode(`no fixture for ${req.url}`),
				headers: { "content-type": "text/plain; charset=utf-8" },
			};
		const body = new Uint8Array(await readFile(path));
		const type = CONTENT_TYPES[extname(path).toLowerCase()];
		return {
			status: 200,
			body,
			headers: type ? { "content-type": type } : {},
		};
	};
}
