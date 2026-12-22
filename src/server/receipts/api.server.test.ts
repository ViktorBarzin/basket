/**
 * The `/api/receipts` routes over HTTP against the built server (`bun run
 * build` first), the S3 stand-in, the mock Authentik, the test database and
 * the Receipt jobs on pg-boss with the fake claude-agent-service
 * (receipt.photo-upload, receipt.keeps-photo, receipt.no-duplicates,
 * shopper.own-data).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
	type BuiltServer,
	CookieJar,
	follow,
	type MockAuthentik,
	startBuiltServer,
	startMockAuthentik,
} from "@viktorbarzin/auth/testing";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";

import { app } from "#/app.config";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import { type FakeS3, startFakeS3 } from "#/test/fake-s3.server";
import { fixture } from "#/test/receipts-data.server";
import { createClaudeClient } from "../claude/client.server";
import { bossOptions } from "../collect/worker.server";
import { receipt, receiptTile } from "../db/schema.server";
import { MAX_TILE_BYTES } from "./api.server";
import { startReceiptJobs } from "./worker.server";

const APP_DIR = resolve(import.meta.dir, "../../..");
const ENTRY = resolve(APP_DIR, ".output/server/index.mjs");
const ready = Boolean(testAdminUrl) && existsSync(ENTRY);

let database: SeededDatabase;
let mock: MockAuthentik;
let server: BuiltServer;
let s3: FakeS3;
let claude: FakeClaude;
let boss: PgBoss;
let a: CookieJar;
let b: CookieJar;
let aSub: string;
const savedEnv = { ...process.env };

async function signIn(username: string): Promise<CookieJar> {
	mock.session = null;
	mock.loginAs = username;
	const jar = new CookieJar();
	await follow(
		`${server.origin}/api/auth/start?return=%2F`,
		jar,
		server.origin,
	);
	return jar;
}

beforeAll(async () => {
	if (!ready) return;
	database = await seededTestDatabase("receipt_api_test");
	s3 = startFakeS3();
	claude = startFakeClaude(() => fixture("read-tesco.json"));
	// The worker side runs in this process, on the same bucket.
	Object.assign(process.env, s3.env);
	boss = new PgBoss(bossOptions({ url: database.url, passwordFile: null }));
	await boss.start();
	await startReceiptJobs({
		boss,
		db: database.db,
		claude: createClaudeClient(claude.settings, { timeoutMs: 5000 }),
	});
	mock = await startMockAuthentik({
		clientId: app.slug,
		usersGroup: app.usersGroup,
	});
	server = await startBuiltServer({
		entry: ENTRY,
		cwd: APP_DIR,
		env: {
			DATABASE_URL: database.url,
			OIDC_DISCOVERY_URL: mock.discoveryUrl,
			OIDC_CLIENT_ID: mock.clientId,
			OIDC_CLIENT_SECRET: mock.clientSecret,
			BETTER_AUTH_SECRET: "test-secret-0123456789abcdef0123456789abcdef",
			AUTHENTIK_API_URL: mock.apiUrl,
			AUTHENTIK_READER_TOKEN: mock.readerToken,
			AUTHENTIK_APPROVER_TOKEN: mock.approverToken,
			...s3.env,
		},
		origin: (port) => ({ PUBLIC_ORIGINS: `http://127.0.0.1:${port}` }),
	});
	const userA = mock.addUser({
		username: "receipts-a@example.com",
		groups: [app.usersGroup],
	});
	aSub = userA.uid;
	mock.addUser({
		username: "receipts-b@example.com",
		groups: [app.usersGroup],
	});
	a = await signIn("receipts-a@example.com");
	b = await signIn("receipts-b@example.com");
}, 90_000);

afterAll(async () => {
	if (!ready) return;
	await server?.stop();
	await mock?.stop();
	await boss?.stop({ graceful: false });
	claude?.stop();
	s3?.stop();
	await database?.drop();
	for (const key of Object.keys(process.env))
		if (!(key in savedEnv)) delete process.env[key];
});

function post(
	path: string,
	jar: CookieJar,
	init: {
		body?: BodyInit;
		headers?: Record<string, string>;
		origin?: boolean;
	} = {},
) {
	return fetch(`${server.origin}${path}`, {
		method: "POST",
		redirect: "manual",
		headers: {
			cookie: jar.header(),
			...(init.origin === false ? {} : { origin: server.origin }),
			...init.headers,
		},
		...(init.body === undefined ? {} : { body: init.body }),
	});
}

function get(path: string, jar: CookieJar) {
	return fetch(`${server.origin}${path}`, {
		redirect: "manual",
		headers: { cookie: jar.header() },
	});
}

function jpeg(seed: number, size = 1024): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(size);
	bytes[0] = 0xff;
	bytes[1] = 0xd8;
	for (let i = 2; i < size; i += 1) bytes[i] = (i * 31 + seed) % 256;
	return bytes;
}

async function newReceipt(jar: CookieJar): Promise<string> {
	const res = await post("/api/receipts", jar);
	expect(res.status).toBe(201);
	const body = (await res.json()) as { receiptId: string; status: string };
	expect(body.status).toBe("uploading");
	return body.receiptId;
}

function putTile(
	jar: CookieJar,
	receiptId: string,
	position: number,
	body: BodyInit,
	type = "image/jpeg",
) {
	return post(`/api/receipts/${receiptId}/tiles`, jar, {
		body,
		headers: { "content-type": type, "x-tile-position": String(position) },
	});
}

async function statusOf(receiptId: string): Promise<string | undefined> {
	const [row] = await database.db
		.select({ status: receipt.status })
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	return row?.status;
}

async function waitFor(
	receiptId: string,
	wanted: string,
): Promise<string | undefined> {
	const deadline = Date.now() + 15_000;
	for (;;) {
		const status = await statusOf(receiptId);
		if (status === wanted || Date.now() > deadline) return status;
		await Bun.sleep(100);
	}
}

describe.skipIf(!ready)("/api/receipts", () => {
	test("receipt.photo-upload: POST /api/receipts answers 201 uploading, and a tile answers 201 {position, sha256} stored at receipts/<sub>/<receiptId>/<n>.jpg", async () => {
		const id = await newReceipt(a);
		const tile = jpeg(1);
		const res = await putTile(a, id, 0, tile);
		expect(res.status).toBe(201);
		const body = (await res.json()) as { position: number; sha256: string };
		expect(body.position).toBe(0);
		expect(body.sha256).toBe(
			new Bun.CryptoHasher("sha256").update(tile).digest("hex"),
		);
		const key = `receipts/${aSub}/${id}/0.jpg`;
		expect(s3.objects.get(key)?.body).toEqual(tile);
		const [row] = await database.db
			.select()
			.from(receiptTile)
			.where(eq(receiptTile.receiptId, id));
		expect(row?.objectKey).toBe(key);
		expect(row?.bytes).toBe(tile.byteLength);
	});

	test("receipt.keeps-photo: GET of a tile streams the stored JPEG", async () => {
		const id = await newReceipt(a);
		const tile = jpeg(2, 4096);
		await putTile(a, id, 0, tile);
		const res = await get(`/api/receipts/${id}/tiles/0`, a);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("image/jpeg");
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(tile);
	});

	test("a tile over 5 MiB answers 413, and a body that is not image/jpeg answers 415", async () => {
		const id = await newReceipt(a);
		const big = await putTile(a, id, 0, new Uint8Array(MAX_TILE_BYTES + 1));
		expect(big.status).toBe(413);
		const png = await putTile(a, id, 0, jpeg(3), "image/png");
		expect(png.status).toBe(415);
		const noPosition = await post(`/api/receipts/${id}/tiles`, a, {
			body: jpeg(3),
			headers: { "content-type": "image/jpeg" },
		});
		expect(noPosition.status).toBe(400);
	});

	test("submit answers 202 and the queued receipt.read reads the Receipt; a tile for a Receipt not uploading or unreadable answers 409", async () => {
		const id = await newReceipt(a);
		await putTile(a, id, 0, jpeg(4));
		await putTile(a, id, 1, jpeg(5));
		const res = await post(`/api/receipts/${id}/submit`, a);
		expect(res.status).toBe(202);
		expect(await waitFor(id, "read")).toBe("read");
		const late = await putTile(a, id, 2, jpeg(6));
		expect(late.status).toBe(409);
		const again = await post(`/api/receipts/${id}/submit`, a);
		expect(again.status).toBe(409);
	});

	test("receipt.no-duplicates: a submit whose tile hashes equal an earlier Receipt's answers 409 same_photo with that receiptId", async () => {
		const first = await newReceipt(a);
		await putTile(a, first, 0, jpeg(7));
		expect((await post(`/api/receipts/${first}/submit`, a)).status).toBe(202);
		const second = await newReceipt(a);
		await putTile(a, second, 0, jpeg(7));
		const res = await post(`/api/receipts/${second}/submit`, a);
		expect(res.status).toBe(409);
		const body = (await res.json()) as {
			error: { code: string };
			receiptId: string;
		};
		expect(body.error.code).toBe("same_photo");
		expect(body.receiptId).toBe(first);
		expect(await statusOf(second)).toBe("uploading");
	});

	test("shopper.own-data: Shopper b gets 404 for Shopper a's Receipt and tile", async () => {
		const id = await newReceipt(a);
		await putTile(a, id, 0, jpeg(8));
		expect((await get(`/api/receipts/${id}/tiles/0`, b)).status).toBe(404);
		expect((await putTile(b, id, 1, jpeg(9))).status).toBe(404);
		expect((await post(`/api/receipts/${id}/submit`, b)).status).toBe(404);
		expect((await get(`/api/receipts/${id}/tiles/0`, a)).status).toBe(200);
	});

	test("receipt.photo-upload: an agent's bearer token gets 403 session_required on every /api/receipts route", async () => {
		const agent = mock.addUser({
			username: "receipts-agent",
			groups: [app.agentsGroup],
		});
		const token = await mock.mintAccessToken({
			sub: agent.uid,
			preferred_username: agent.username,
			groups: agent.groups,
		});
		const id = await newReceipt(a);
		await putTile(a, id, 0, jpeg(10));
		const auth = { authorization: `Bearer ${token}` };
		const calls: [string, string, RequestInit][] = [
			["POST", "/api/receipts", {}],
			[
				"POST",
				`/api/receipts/${id}/tiles`,
				{
					body: jpeg(11),
					headers: {
						...auth,
						"content-type": "image/jpeg",
						"x-tile-position": "1",
					},
				},
			],
			["GET", `/api/receipts/${id}/tiles/0`, {}],
			["POST", `/api/receipts/${id}/submit`, {}],
		];
		for (const [method, path, init] of calls) {
			const res = await fetch(`${server.origin}${path}`, {
				method,
				redirect: "manual",
				headers: auth,
				...init,
			});
			expect([path, res.status]).toEqual([path, 403]);
			const body = (await res.json()) as { error: { code: string } };
			expect(body.error.code).toBe("session_required");
		}
		const [row] = await database.db
			.select({ n: receipt.id })
			.from(receipt)
			.where(eq(receipt.ownerSub, agent.uid));
		expect(row).toBeUndefined();
		expect(await statusOf(id)).toBe("uploading");
	});

	test("a call without a session answers 401, and one without the CSRF origin answers 403", async () => {
		const anonymous = await fetch(`${server.origin}/api/receipts`, {
			method: "POST",
			headers: { origin: server.origin },
		});
		expect(anonymous.status).toBe(401);
		const noOrigin = await post("/api/receipts", a, { origin: false });
		expect(noOrigin.status).toBe(403);
	});
});
