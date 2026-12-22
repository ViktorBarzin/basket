/**
 * The `receipt.read` job with the fake claude-agent-service, the S3
 * stand-in and the test database (receipt.reads-lines,
 * receipt.unreadable-said, receipt.discount-lines).
 */
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { asc, eq } from "drizzle-orm";

import { receiptKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import { type FakeS3, startFakeS3 } from "#/test/fake-s3.server";
import {
	chainId,
	eventually,
	fixture,
	listenEvents,
	makeStore,
	type RealtimeEvent,
} from "#/test/receipts-data.server";
import { type Bucket, createBucketClient, putStream } from "../bucket.server";
import { createClaudeClient } from "../claude/client.server";
import { receipt, receiptLine, receiptTile } from "../db/schema.server";
import { RECEIPT_MATCH } from "./common.server";
import { READ_MODEL, readReceipt } from "./read.server";
import { tileKey } from "./tiles.server";
import { getReceiptView } from "./view.server";

let database: SeededDatabase;
let s3: FakeS3;
let files: Bucket;
let claude: FakeClaude;
let tescoStore: string;
let listener: Awaited<ReturnType<typeof listenEvents>>;
const sent: { name: string; data: object }[] = [];
const queue = {
	send: async (name: string, data: object) => {
		sent.push({ name, data });
		return "job";
	},
};

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_read_test");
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
	claude = startFakeClaude();
	tescoStore = await makeStore(database.db, {
		chainId: await chainId(database.db, "GB", "tesco"),
		name: "Tesco Express",
		address: "12 Example Road, London E1 1AA",
	});
	listener = await listenEvents(database.url);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listener?.close();
	claude?.stop();
	s3?.stop();
	await database?.drop();
});

beforeEach(() => {
	if (!testAdminUrl) return;
	claude.requests.length = 0;
	sent.length = 0;
});

function deps() {
	return {
		db: database.db,
		claude: createClaudeClient(claude.settings, { timeoutMs: 5000 }),
		files,
		queue,
	};
}

/** A Receipt in `reading` with `tiles` stored tiles. */
async function readingReceipt(owner: string, tiles = 1): Promise<string> {
	const [row] = await database.db
		.insert(receipt)
		.values({ ownerSub: owner, status: "reading" })
		.returning({ id: receipt.id });
	if (!row) throw new Error("no receipt");
	for (let position = 0; position < tiles; position += 1) {
		const key = tileKey(owner, row.id, position);
		await putStream(
			files,
			key,
			new Uint8Array([0xff, 0xd8, position]),
			"image/jpeg",
		);
		await database.db.insert(receiptTile).values({
			receiptId: row.id,
			position,
			objectKey: key,
			sha256: `hash-${row.id}-${position}`,
			bytes: 3,
		});
	}
	return row.id;
}

async function linesOf(receiptId: string) {
	return database.db
		.select()
		.from(receiptLine)
		.where(eq(receiptLine.receiptId, receiptId))
		.orderBy(asc(receiptLine.position));
}

async function receiptRow(receiptId: string) {
	const [row] = await database.db
		.select()
		.from(receipt)
		.where(eq(receipt.id, receiptId));
	if (!row) throw new Error("no receipt");
	return row;
}

describe.skipIf(!testAdminUrl)("receipt.read", () => {
	test("receipt.reads-lines: the Tesco answer saves Store name, date, total and every line in minor units", async () => {
		claude.answer = () => fixture("read-tesco.json");
		const id = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), id)).toBe("read");
		const row = await receiptRow(id);
		expect(row.status).toBe("read");
		expect(row.storeId).toBe(tescoStore);
		expect(row.chainId).toBe(await chainId(database.db, "GB", "tesco"));
		expect(row.totalMinor).toBe(435);
		expect(row.currency).toBe("GBP");
		expect(row.receiptNumber).toBe("4281");
		// 18:42 in London in December is 18:42 UTC.
		expect(row.purchasedAt?.toISOString()).toBe("2026-12-20T18:42:00.000Z");
		expect(row.readStore?.name).toBe("Tesco Express");
		const lines = await linesOf(id);
		expect(
			lines.map((l) => [l.name, Number(l.quantity), l.amountMinor, l.kind]),
		).toEqual([
			["TESCO SEMI SKIM MILK 4PT", 1, 175, "item"],
			["TESCO WHITE BREAD 800G", 1, 140, "item"],
			["BAKERY SOURDOUGH", 1, 120, "item"],
		]);
		expect(sent).toEqual([{ name: RECEIPT_MATCH, data: { receiptId: id } }]);
	});

	test("receipt.reads-lines: the job makes exactly one sonnet call with one image part per tile", async () => {
		claude.answer = () => fixture("read-tesco.json");
		const id = await readingReceipt("reader-a", 3);
		await readReceipt(deps(), id);
		expect(claude.requests.length).toBe(1);
		const request = claude.requests[0];
		expect(request?.body.model).toBe(READ_MODEL);
		expect(request?.body.no_tools).toBe(true);
		const user = request?.body.messages.find((m) => m.role === "user");
		const parts = user?.content as {
			type: string;
			image_url?: { url: string };
		}[];
		const images = parts.filter((p) => p.type === "image_url");
		expect(images.length).toBe(3);
		expect(
			images[0]?.image_url?.url.startsWith("data:image/jpeg;base64,"),
		).toBe(true);
	});

	test("receipt.unreadable-said: an answer with an unreadable part sets status unreadable, stores the part, and adds no line the answer did not give", async () => {
		claude.answer = () => fixture("read-unreadable.json");
		const id = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), id)).toBe("unreadable");
		const row = await receiptRow(id);
		expect(row.unreadable).toEqual([
			{ where: "bottom third, after line 2", reason: "blurred" },
		]);
		expect((await linesOf(id)).length).toBe(2);
		// A null field stays null: no total was read.
		expect(row.totalMinor).toBeNull();
	});

	test("receipt.unreadable-said: a line with no readable amount is named, not saved", async () => {
		const answer = JSON.parse(fixture("read-tesco.json"));
		answer.lines[1].amount = null;
		claude.answer = () => JSON.stringify(answer);
		const id = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), id)).toBe("unreadable");
		expect((await linesOf(id)).map((l) => l.name)).toEqual([
			"TESCO SEMI SKIM MILK 4PT",
			"BAKERY SOURDOUGH",
		]);
		expect((await receiptRow(id)).unreadable[0]?.where).toContain(
			"TESCO WHITE BREAD 800G",
		);
	});

	test("receipt.discount-lines: a discount line is stored with kind discount and adjusts_line_id of its item; a loose item keeps its weight in kg", async () => {
		claude.answer = () => fixture("read-adjustments.json");
		const id = await readingReceipt("reader-a");
		await readReceipt(deps(), id);
		const lines = await linesOf(id);
		const [milk, saving, water, deposit, bananas] = lines;
		expect(saving?.kind).toBe("discount");
		expect(saving?.amountMinor).toBe(-30);
		expect(saving?.adjustsLineId).toBe(milk?.id ?? "");
		expect(deposit?.kind).toBe("deposit");
		expect(deposit?.adjustsLineId).toBe(water?.id ?? "");
		expect(bananas?.quantityUnit).toBe("kg");
		expect(Number(bananas?.quantity)).toBe(0.82);
		expect(milk?.adjustsLineId).toBeNull();
	});

	test("receipt.discount-lines: a discount printed above its item keeps its link, and a link to itself or to a discount is dropped", async () => {
		const line = (
			name: string,
			amount: number,
			kind: string,
			adjusts: number | null,
		) => ({ name, quantity: 1, unit: "piece", amount, kind, adjusts });
		claude.answer = () =>
			JSON.stringify({
				...JSON.parse(fixture("read-tesco.json")),
				lines: [
					line("CLUBCARD PRICE SAVING", -0.3, "discount", 1),
					line("TESCO SEMI SKIM MILK 4PT", 1.75, "item", null),
					line("SELF SAVING", -0.1, "discount", 2),
					line("DISCOUNT ON A DISCOUNT", -0.1, "discount", 0),
				],
			});
		const id = await readingReceipt("reader-a");
		await readReceipt(deps(), id);
		const [saving, milk, self, onDiscount] = await linesOf(id);
		expect(milk?.kind).toBe("item");
		expect(saving?.adjustsLineId).toBe(milk?.id ?? "");
		expect(self?.adjustsLineId).toBeNull();
		expect(onDiscount?.adjustsLineId).toBeNull();
	});

	test("receipt.discount-lines: a discount read as a positive amount is stored as a saving, below zero", async () => {
		const answer = JSON.parse(fixture("read-adjustments.json"));
		const saving = answer.lines.find(
			(l: { kind: string }) => l.kind === "discount",
		);
		saving.amount = Math.abs(saving.amount);
		claude.answer = () => JSON.stringify(answer);
		const id = await readingReceipt("reader-a");
		await readReceipt(deps(), id);
		const stored = (await linesOf(id)).find((l) => l.kind === "discount");
		expect(stored?.amountMinor).toBe(-30);
	});

	test("receipt.reads-lines: a Bulgarian Receipt in EUR keeps the shop's wording and finds the Chain in BG", async () => {
		claude.answer = () => fixture("read-kaufland-bg.json");
		const id = await readingReceipt("reader-a");
		await readReceipt(deps(), id);
		const row = await receiptRow(id);
		expect(row.chainId).toBe(await chainId(database.db, "BG", "kaufland"));
		// 17:20 in Sofia in December is 15:20 UTC.
		expect(row.purchasedAt?.toISOString()).toBe("2026-12-18T15:20:00.000Z");
		expect((await linesOf(id))[0]?.name).toBe("ПРЯСНО МЛЯКО 3% 1Л");
		// No Store is close enough: the Shopper picks or adds one.
		expect(row.storeId).toBeNull();
	});

	test("an answer that fails the schema twice sets read_error and status failed", async () => {
		claude.answer = () => JSON.stringify({ lines: "not a list" });
		const id = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), id)).toBe("failed");
		const row = await receiptRow(id);
		expect(row.readError).toContain("schema");
		expect(claude.requests.length).toBe(2);
		expect(sent).toEqual([]);
	});

	test("one 503 is tried again; a second 503 sets status failed", async () => {
		let calls = 0;
		claude.answer = () => {
			calls += 1;
			return calls === 1
				? new Response("busy", { status: 503 })
				: fixture("read-tesco.json");
		};
		const ok = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), ok)).toBe("read");
		claude.answer = () => new Response("busy", { status: 503 });
		const bad = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), bad)).toBe("failed");
		expect((await receiptRow(bad)).readError).toContain("503");
	});

	test("receipt.unreadable-said: a purchased_at that is not a real date and time is left empty and named, and the rest of the Receipt is read", async () => {
		for (const printed of ["2026-02-30T12:00", "2026-12-20T25:61"]) {
			claude.answer = () =>
				JSON.stringify({
					...JSON.parse(fixture("read-tesco.json")),
					purchased_at: printed,
				});
			const id = await readingReceipt("reader-a");
			expect(await readReceipt(deps(), id)).toBe("unreadable");
			const row = await receiptRow(id);
			expect(row.purchasedAt).toBeNull();
			expect(row.totalMinor).toBe(435);
			expect(row.unreadable).toContainEqual({
				where: "purchase date",
				reason: `"${printed}" is not a real date and time`,
			});
			expect((await linesOf(id)).length).toBeGreaterThan(0);
		}
	});

	test("receipt.unreadable-said: a purchased_at later than today in the Country is left empty and named", async () => {
		claude.answer = () =>
			JSON.stringify({
				...JSON.parse(fixture("read-tesco.json")),
				purchased_at: "2099-12-20T18:42",
			});
		const id = await readingReceipt("reader-a");
		expect(await readReceipt(deps(), id)).toBe("unreadable");
		const row = await receiptRow(id);
		expect(row.purchasedAt).toBeNull();
		expect(row.unreadable).toContainEqual({
			where: "purchase date",
			reason: '"2099-12-20T18:42" is later than today',
		});
	});

	test("receipt.unreadable-said: a failed read shows the Shopper no service name or status code", async () => {
		claude.answer = () =>
			new Response("Something went wrong!", { status: 500 });
		const id = await readingReceipt("reader-view");
		expect(await readReceipt(deps(), id)).toBe("failed");
		// The detail stays on the row and in the logs for whoever fixes it.
		expect((await receiptRow(id)).readError).toContain("500");
		const view = await getReceiptView(database.db, "reader-view", id);
		expect(view.status).toBe("failed");
		const shown = JSON.stringify(view);
		expect(shown).not.toContain("answered 500");
		expect(shown).not.toContain("claude-agent-service");
		expect(shown).not.toContain("Something went wrong");
	});

	test("a Receipt not in reading is left alone", async () => {
		const id = await readingReceipt("reader-a");
		await database.db
			.update(receipt)
			.set({ status: "confirmed" })
			.where(eq(receipt.id, id));
		expect(await readReceipt(deps(), id)).toBe("confirmed");
		expect(claude.requests.length).toBe(0);
	});

	test("shopper.own-data: the read publishes receiptKeys to the owner's sub only", async () => {
		claude.answer = () => fixture("read-tesco.json");
		const id = await readingReceipt("reader-owner");
		await readReceipt(deps(), id);
		const mine = (e: RealtimeEvent) =>
			e.to === "reader-owner" &&
			JSON.stringify(e.event.keys) === JSON.stringify([receiptKeys.all]);
		expect(await eventually(() => listener.events.some(mine))).toBe(true);
		expect(
			listener.events.some(
				(e) =>
					e.to === null &&
					JSON.stringify(e.event.keys).includes(receiptKeys.all[0]),
			),
		).toBe(false);
	});
});
