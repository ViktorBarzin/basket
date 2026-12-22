/**
 * The `receipt.match` job (research R7, contracts/claude-calls.md
 * "receipt.match") with the fake claude-agent-service and the test
 * database (match.line-to-product, match.line-to-type).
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

import { receiptKeys, typeKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	type FakeClaude,
	startFakeClaude,
	userMessage,
} from "#/test/fake-claude.server";
import {
	chainId,
	eventually,
	fixture,
	listenEvents,
	makePrice,
	makeProduct,
	makeReceipt,
	makeStore,
	typeId,
} from "#/test/receipts-data.server";
import { createClaudeClient } from "../claude/client.server";
import { productType, receiptLine } from "../db/schema.server";
import {
	lineCandidates,
	MATCH_MODEL,
	MAX_CANDIDATES,
	MatchError,
	matchReceipt,
} from "./match.server";

const DAY = "2026-12-20";
let database: SeededDatabase;
let claude: FakeClaude;
let listener: Awaited<ReturnType<typeof listenEvents>>;
let tesco: string;
let storeId: string;
let milkType: string;
let breadType: string;
let tescoMilk: string;

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("receipt_match_test");
	const db = database.db;
	claude = startFakeClaude();
	listener = await listenEvents(database.url);
	tesco = await chainId(db, "GB", "tesco");
	storeId = await makeStore(db, { chainId: tesco, name: "Tesco Express" });
	milkType = await typeId(db, "semi-skimmed-milk-2-pints");
	breadType = await typeId(db, "white-bread-800g");
	tescoMilk = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-milk",
		name: "Tesco British Semi Skimmed Milk 2.272L, 4 Pints",
		typeId: milkType,
		size: [2272, "ml"],
	});
	await makePrice(db, {
		productId: tescoMilk,
		sourceSlug: "tesco-xapi",
		amountMinor: 175,
		seenFrom: "2026-12-18",
	});
	// A Product at the same amount, far in name: it still comes first.
	const cream = await makeProduct(db, {
		chainId: tesco,
		code: "tesco-cream",
		name: "Tesco Double Cream 300ml",
		typeId: null,
	});
	await makePrice(db, {
		productId: cream,
		sourceSlug: "tesco-xapi",
		amountMinor: 175,
		seenFrom: "2026-12-19",
	});
	for (let i = 0; i < 10; i += 1)
		await makeProduct(db, {
			chainId: tesco,
			code: `tesco-milk-${i}`,
			name: `Tesco Milk Variety ${i} 1 Pint`,
			typeId: milkType,
		});
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listener?.close();
	claude?.stop();
	await database?.drop();
});

beforeEach(() => {
	if (testAdminUrl) claude.requests.length = 0;
});

async function tescoReceipt(owner: string) {
	return makeReceipt(database.db, {
		ownerSub: owner,
		chainId: tesco,
		storeId,
		purchasedAt: new Date(`${DAY}T18:42:00Z`),
		totalMinor: 435,
		lines: [
			{ name: "TESCO SEMI SKIM MILK 4PT", amountMinor: 175 },
			{ name: "TESCO WHITE BREAD 800G", amountMinor: 140 },
			{ name: "BAKERY SOURDOUGH", amountMinor: 120 },
		],
	});
}

function answerFor() {
	return fixture("match-tesco.json", {
		"product:tesco-milk": tescoMilk,
		"type:white-bread-800g": breadType,
	});
}

async function lines(receiptId: string) {
	return database.db
		.select()
		.from(receiptLine)
		.where(eq(receiptLine.receiptId, receiptId))
		.orderBy(asc(receiptLine.position));
}

const deps = () => ({
	db: database.db,
	claude: createClaudeClient(claude.settings, { timeoutMs: 5000 }),
});

describe.skipIf(!testAdminUrl)("receipt.match", () => {
	test("candidates are at most 8 Products of the Chain, those at the line's amount within 7 days first, then the closest names", async () => {
		const found = await lineCandidates(database.db, {
			chainId: tesco,
			storeId,
			day: DAY,
			line: {
				name: "TESCO SEMI SKIM MILK 4PT",
				amountMinor: 175,
				quantity: 1,
				quantityUnit: "piece",
			},
		});
		expect(found.length).toBe(MAX_CANDIDATES);
		const exact = found.filter((c) => c.amountMatch).map((c) => c.id);
		expect(exact.length).toBe(2);
		expect(exact).toContain(tescoMilk);
		expect(found.slice(0, 2).every((c) => c.amountMatch)).toBe(true);
		// 8 days after the Price opened is outside the window for a Price that closed.
		const later = await lineCandidates(database.db, {
			chainId: tesco,
			storeId,
			day: "2027-02-01",
			line: {
				name: "TESCO SEMI SKIM MILK 4PT",
				amountMinor: 999,
				quantity: 1,
				quantityUnit: "piece",
			},
		});
		expect(later.some((c) => c.amountMatch)).toBe(false);
	});

	test("match.line-to-product: a candidate the answer picks sets product_id, and the line's type is the Product's", async () => {
		claude.answer = answerFor;
		const { receiptId } = await tescoReceipt("match-a");
		await matchReceipt(deps(), receiptId);
		const [milk] = await lines(receiptId);
		expect(milk?.productId).toBe(tescoMilk);
		expect(milk?.productTypeId).toBeNull();
		expect(milk?.matchSource).toBe("claude");
	});

	test("match.line-to-type: a line with no Product gets the answer's type_id, or a new Product type with name_en and name_bg from new_type", async () => {
		claude.answer = answerFor;
		const { receiptId } = await tescoReceipt("match-a");
		const result = await matchReceipt(deps(), receiptId);
		expect(result.newTypes).toBe(1);
		const [, bread, sourdough] = await lines(receiptId);
		expect(bread?.productId).toBeNull();
		expect(bread?.productTypeId).toBe(breadType);
		const [made] = await database.db
			.select()
			.from(productType)
			.where(eq(productType.id, sourdough?.productTypeId ?? ""));
		expect(made?.nameEn).toBe("sourdough loaf, 800 g");
		expect(made?.nameBg).toBe("хляб с квас, 800 г");
		expect(made?.origin).toBe("claude");
	});

	test("the job makes exactly one haiku call per Receipt, with the lines, their candidates and the types", async () => {
		claude.answer = answerFor;
		const { receiptId } = await tescoReceipt("match-a");
		await matchReceipt(deps(), receiptId);
		expect(claude.requests.length).toBe(1);
		const request = claude.requests[0];
		if (!request) throw new Error("no request");
		expect(request.body.model).toBe(MATCH_MODEL);
		const sent = userMessage(request) as {
			chain: string;
			date: string;
			types: { id: string }[];
			lines: {
				index: number;
				unit_amount: number;
				candidates: { id: string }[];
			}[];
		};
		expect(sent.chain).toBe("Tesco");
		expect(sent.date).toBe(DAY);
		expect(sent.lines.length).toBe(3);
		expect(sent.lines[0]?.unit_amount).toBe(1.75);
		expect(sent.lines[0]?.candidates.map((c) => c.id)).toContain(tescoMilk);
		expect(sent.types.map((t) => t.id)).toContain(milkType);
	});

	test("an unknown candidate or type id fails the answer and writes nothing", async () => {
		const { receiptId } = await tescoReceipt("match-a");
		claude.answer = () =>
			JSON.stringify({
				lines: [{ index: 0, product_id: crypto.randomUUID(), type_id: null }],
			});
		await expect(matchReceipt(deps(), receiptId)).rejects.toBeInstanceOf(
			MatchError,
		);
		claude.answer = () =>
			JSON.stringify({
				lines: [{ index: 0, product_id: null, type_id: crypto.randomUUID() }],
			});
		await expect(matchReceipt(deps(), receiptId)).rejects.toBeInstanceOf(
			MatchError,
		);
		expect(
			(await lines(receiptId)).every((l) => l.matchSource === "none"),
		).toBe(true);
	});

	test("match.shopper-corrects: a line the Shopper matched is not sent, and a late match job does not overwrite it", async () => {
		const { receiptId, lineIds } = await tescoReceipt("match-a");
		await database.db
			.update(receiptLine)
			.set({ productTypeId: milkType, matchSource: "shopper" })
			.where(eq(receiptLine.id, lineIds[1] ?? ""));
		claude.answer = () =>
			JSON.stringify({
				lines: [
					{ index: 0, product_id: tescoMilk, type_id: null },
					{ index: 1, product_id: null, type_id: breadType },
				],
			});
		await matchReceipt(deps(), receiptId);
		const [milk, bread, sourdough] = await lines(receiptId);
		expect(milk?.productId).toBe(tescoMilk);
		expect(bread?.productTypeId).toBe(milkType);
		expect(bread?.matchSource).toBe("shopper");
		expect(sourdough?.productTypeId).toBe(breadType);
		const request = claude.requests[0];
		if (!request) throw new Error("no request");
		const sent = userMessage(request) as { lines: { name: string }[] };
		expect(sent.lines.map((l) => l.name)).toEqual([
			"TESCO SEMI SKIM MILK 4PT",
			"BAKERY SOURDOUGH",
		]);
	});

	test("it publishes receiptKeys to the owner and typeKeys to everyone when it adds a type", async () => {
		claude.answer = answerFor;
		const { receiptId } = await tescoReceipt("match-owner");
		await matchReceipt(deps(), receiptId);
		const has = (to: string | null, key: readonly string[]) =>
			listener.events.some(
				(e) =>
					e.to === to &&
					JSON.stringify(e.event.keys).includes(JSON.stringify(key)),
			);
		expect(await eventually(() => has("match-owner", receiptKeys.all))).toBe(
			true,
		);
		expect(await eventually(() => has(null, typeKeys.all))).toBe(true);
	});
});
