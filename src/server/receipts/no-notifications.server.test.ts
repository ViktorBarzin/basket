/**
 * shopper.no-notifications: reading, matching and confirming a Receipt and
 * opening the Due list send no request to any host but the fake
 * claude-agent-service. Every outgoing `fetch` is recorded; the bucket's
 * S3 client talks only to the S3 stand-in.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import { type FakeS3, startFakeS3 } from "#/test/fake-s3.server";
import {
	chainId,
	fixture,
	makeStore,
	typeId,
} from "#/test/receipts-data.server";
import { type Bucket, createBucketClient, putStream } from "../bucket.server";
import { createClaudeClient } from "../claude/client.server";
import { receipt, receiptLine, receiptTile } from "../db/schema.server";
import { getDueList } from "../due/list.server";
import { confirmReceipt } from "./confirm.server";
import { matchReceipt } from "./match.server";
import { readReceipt } from "./read.server";
import { tileKey } from "./tiles.server";

let database: SeededDatabase;
let claude: FakeClaude;
let s3: FakeS3;
let files: Bucket;
const hosts: string[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_quiet_test");
	claude = startFakeClaude();
	s3 = startFakeS3();
	files = {
		client: createBucketClient({
			endpoint: s3.url,
			region: "garage",
			bucket: s3.bucket,
			accessKeyId: "GKtest",
			secretAccessKey: "test-secret",
		}),
		name: s3.bucket,
	};
	await makeStore(database.db, {
		chainId: await chainId(database.db, "GB", "tesco"),
		name: "Tesco Express",
		address: "12 Example Road, London E1 1AA",
	});
}, 60_000);

afterAll(async () => {
	globalThis.fetch = realFetch;
	if (!testAdminUrl) return;
	claude?.stop();
	s3?.stop();
	await database?.drop();
});

describe.skipIf(!testAdminUrl)("no notifications", () => {
	test("shopper.no-notifications: reading, confirming a Receipt and opening the Due list send no request to any host but the fake claude-agent-service and the S3 stand-in", async () => {
		const db = database.db;
		const owner = "quiet-a";
		const [row] = await db
			.insert(receipt)
			.values({ ownerSub: owner, status: "reading" })
			.returning({ id: receipt.id });
		const id = row?.id ?? "";
		const key = tileKey(owner, id, 0);
		await putStream(files, key, new Uint8Array([0xff, 0xd8, 1]), "image/jpeg");
		await db.insert(receiptTile).values({
			receiptId: id,
			position: 0,
			objectKey: key,
			sha256: "x",
			bytes: 3,
		});

		const recording: typeof fetch = Object.assign(
			(
				input: Parameters<typeof fetch>[0],
				init?: Parameters<typeof fetch>[1],
			) => {
				const url =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.href
							: input.url;
				hosts.push(new URL(url).host);
				return realFetch(input, init);
			},
			{ preconnect: realFetch.preconnect },
		);
		globalThis.fetch = recording;
		const bread = await typeId(db, "white-bread-800g");
		claude.answer = (req) =>
			req.body.model === "haiku"
				? JSON.stringify({
						lines: [0, 1, 2].map((index) => ({
							index,
							product_id: null,
							type_id: bread,
						})),
					})
				: fixture("read-tesco.json");
		const client = createClaudeClient(claude.settings, { timeoutMs: 5000 });
		const queue = { send: async () => "job" };
		expect(await readReceipt({ db, claude: client, files, queue }, id)).toBe(
			"read",
		);
		await matchReceipt({ db, claude: client }, id);
		expect((await confirmReceipt(db, owner, id)).status).toBe("confirmed");
		await getDueList(db, owner, { country: "GB" });
		globalThis.fetch = realFetch;

		const claudeHost = new URL(claude.url).host;
		const s3Host = new URL(s3.url).host;
		expect(hosts.length).toBeGreaterThan(0);
		expect(hosts.every((h) => h === claudeHost || h === s3Host)).toBe(true);
		const lines = await db.select().from(receiptLine);
		expect(lines.length).toBe(3);
	});
});
