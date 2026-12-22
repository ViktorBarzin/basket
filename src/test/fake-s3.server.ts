/**
 * An in-memory S3 stand-in for tests: path-style PutObject, GetObject and
 * DeleteObject, enough for `putStream` and `getStream` in bucket.server.ts.
 * Tests read `objects` to see what was stored. No test talks to Garage.
 */
import type { Server } from "bun";

export interface StoredBlob {
	body: Uint8Array<ArrayBuffer>;
	contentType: string | null;
}

export interface FakeS3 {
	url: string;
	bucket: string;
	/** Key to object. */
	objects: Map<string, StoredBlob>;
	/** The S3_* variables for a server or worker that should use it. */
	env: Record<string, string>;
	stop(): void;
}

function notFound(key: string): Response {
	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message><Key>${key}</Key></Error>`,
		{ status: 404, headers: { "content-type": "application/xml" } },
	);
}

export function startFakeS3(bucket = "basket-test"): FakeS3 {
	const objects = new Map<string, StoredBlob>();
	const server: Server<undefined> = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const [, name, ...rest] = url.pathname.split("/");
			const key = decodeURIComponent(rest.join("/"));
			if (name !== bucket || key === "")
				return new Response("no such bucket", { status: 404 });
			if (request.method === "PUT") {
				const body = new Uint8Array(await request.arrayBuffer());
				objects.set(key, {
					body,
					contentType: request.headers.get("content-type"),
				});
				return new Response(null, {
					status: 200,
					headers: { etag: `"${Bun.hash(body).toString(16)}"` },
				});
			}
			if (request.method === "GET" || request.method === "HEAD") {
				const found = objects.get(key);
				if (!found) return notFound(key);
				return new Response(request.method === "HEAD" ? null : found.body, {
					headers: {
						"content-type": found.contentType ?? "application/octet-stream",
						"content-length": String(found.body.byteLength),
					},
				});
			}
			if (request.method === "DELETE") {
				objects.delete(key);
				return new Response(null, { status: 204 });
			}
			return new Response("not supported", { status: 501 });
		},
	});
	const url = `http://127.0.0.1:${server.port}`;
	return {
		url,
		bucket,
		objects,
		env: {
			S3_ENDPOINT: url,
			S3_REGION: "garage",
			S3_BUCKET: bucket,
			S3_ACCESS_KEY_ID: "GKtest",
			S3_SECRET_ACCESS_KEY: "test-secret",
		},
		stop: () => server.stop(true),
	};
}
