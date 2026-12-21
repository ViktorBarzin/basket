/**
 * types.assign against a real Postgres (TEST_DATABASE_URL) and the fake
 * claude-agent-service.
 */
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { eq, inArray } from "drizzle-orm";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	type ChatRequest,
	type FakeClaude,
	startFakeClaude,
	userMessage,
} from "#/test/fake-claude.server";
import { createClaudeClient } from "../claude/client.server";
import { product, productType } from "../db/schema.server";
import { chainIdBySlug } from "../db/seed.server";
import { AssignError, assignTypes, chainsWaiting } from "./assign.server";

let database: SeededDatabase;
let fake: FakeClaude;

beforeAll(async () => {
	fake = startFakeClaude();
	if (!testAdminUrl) return;
	database = await seededTestDatabase("assign_test");
});
afterAll(async () => {
	fake.stop();
	if (testAdminUrl) await database.drop();
});
beforeEach(() => {
	fake.requests.length = 0;
});

interface SentProduct {
	id: string;
	name: string;
	fixed_type_id: string | null;
}
interface Sent {
	chain: string;
	country: string;
	language: string;
	types: { id: string; name: string }[];
	products: SentProduct[];
}
const sent = (req: ChatRequest) => userMessage(req) as Sent;

async function typeId(slug: string): Promise<string> {
	const [row] = await database.db
		.select()
		.from(productType)
		.where(eq(productType.slug, slug));
	if (!row) throw new Error(slug);
	return row.id;
}

let n = 0;
async function addProducts(
	chainSlug: string,
	count: number,
	extra: Partial<typeof product.$inferInsert> = {},
	country: "GB" | "BG" = "GB",
): Promise<string[]> {
	const chainId = await chainIdBySlug(database.db, country, chainSlug);
	const rows = await database.db
		.insert(product)
		.values(
			Array.from({ length: count }, () => {
				n += 1;
				return {
					chainId,
					code: `as-${n}`,
					name: `Semi Skimmed Milk 4 Pints ${n}`,
					...extra,
				};
			}),
		)
		.returning({ id: product.id });
	return rows.map((r) => r.id);
}

/** Answers every Product with one existing type, brand Tesco and 2,272 ml. */
function answerAll(type: string) {
	return (req: ChatRequest) =>
		JSON.stringify({
			products: sent(req).products.map((p) => ({
				id: p.id,
				type_id: p.fixed_type_id ?? type,
				new_type: null,
				brand: "Tesco",
				size_quantity: 2272,
				size_unit: "ml",
				pack_count: 1,
			})),
		});
}

describe.skipIf(!testAdminUrl)("types.assign", () => {
	test("type.assigned-once: an unassigned Product gets one type, brand and size, and a second run sends no call", async () => {
		const milk = await typeId("semi-skimmed-milk-2-pints");
		const [id] = await addProducts("tesco", 1);
		fake.answer = answerAll(milk);
		const claude = createClaudeClient(fake.settings);
		const chainId = await chainIdBySlug(database.db, "GB", "tesco");
		expect(await chainsWaiting(database.db)).toContain(chainId);
		const first = await assignTypes(database.db, claude, { chainId });
		expect(first).toMatchObject({ batches: 1, assigned: 1 });
		expect(fake.requests).toHaveLength(1);
		expect(sent(fake.requests[0] as ChatRequest)).toMatchObject({
			chain: "Tesco",
			country: "GB",
			language: "en",
		});
		const [row] = await database.db
			.select()
			.from(product)
			.where(eq(product.id, id ?? ""));
		expect(row).toMatchObject({
			productTypeId: milk,
			typeSource: "claude",
			brand: "Tesco",
			sizeQuantity: 2272,
			sizeUnit: "ml",
			packCount: 1,
		});
		expect(row?.typeAssignedAt).toBeInstanceOf(Date);
		const second = await assignTypes(database.db, claude, { chainId });
		expect(second.batches).toBe(0);
		expect(fake.requests).toHaveLength(1);
	});

	test("type.new-type-allowed: a new_type answer adds a Product type with origin claude", async () => {
		const [id] = await addProducts("asda", 1, {
			name: "Strawberry Milkshake 1L",
		});
		fake.answer = (req) =>
			JSON.stringify({
				products: sent(req).products.map((p) => ({
					id: p.id,
					type_id: null,
					new_type: {
						name_en: "flavoured milk drink, 1 L",
						name_bg: "ароматизирана млечна напитка, 1 л",
						unit: "ml",
						band_min: 750,
						band_max: 1250,
						search_terms_en: ["flavoured milk"],
						search_terms_bg: [],
					},
					brand: "Asda",
					size_quantity: 1000,
					size_unit: "ml",
					pack_count: 1,
				})),
			});
		const result = await assignTypes(
			database.db,
			createClaudeClient(fake.settings),
			{
				chainId: await chainIdBySlug(database.db, "GB", "asda"),
			},
		);
		expect(result.newTypes).toBe(1);
		const [row] = await database.db
			.select()
			.from(product)
			.where(eq(product.id, id ?? ""));
		const [created] = await database.db
			.select()
			.from(productType)
			.where(eq(productType.id, row?.productTypeId ?? ""));
		expect(created).toMatchObject({
			slug: "flavoured-milk-drink-1-l",
			nameEn: "flavoured milk drink, 1 L",
			origin: "claude",
			unit: "ml",
		});
	});

	test("type.correction-sticks: a Product typed by a Shopper is never sent and never written", async () => {
		const butter = await typeId("butter-250g");
		const [shopperOne] = await addProducts("morrisons", 1, {
			productTypeId: butter,
			typeSource: "shopper",
		});
		const [other] = await addProducts("morrisons", 1);
		fake.answer = answerAll(await typeId("semi-skimmed-milk-2-pints"));
		await assignTypes(database.db, createClaudeClient(fake.settings), {
			chainId: await chainIdBySlug(database.db, "GB", "morrisons"),
		});
		const ids = fake.requests.flatMap((r) => sent(r).products.map((p) => p.id));
		expect(ids).toEqual([other ?? ""]);
		const [row] = await database.db
			.select()
			.from(product)
			.where(eq(product.id, shopperOne ?? ""));
		expect(row).toMatchObject({
			productTypeId: butter,
			typeSource: "shopper",
			typeAssignedAt: null,
		});
	});

	test("batches hold at most 100 Products of one Chain", async () => {
		await addProducts("waitrose", 150);
		await addProducts("iceland", 3);
		fake.answer = answerAll(await typeId("semi-skimmed-milk-2-pints"));
		const result = await assignTypes(
			database.db,
			createClaudeClient(fake.settings),
			{
				chainId: await chainIdBySlug(database.db, "GB", "waitrose"),
			},
		);
		expect(result).toMatchObject({ batches: 2, assigned: 150 });
		expect(fake.requests.map((r) => sent(r).products.length)).toEqual([
			100, 50,
		]);
		expect(new Set(fake.requests.map((r) => sent(r).chain))).toEqual(
			new Set(["Waitrose"]),
		);
	});

	test("type.seeded-from-government-list: a fixed type is sent as fixed_type_id and must come back unchanged", async () => {
		const freshMilk = await typeId("fresh-milk-3-1l");
		const [id] = await addProducts(
			"kaufland",
			1,
			{
				name: "Прясно мляко Верея 3% 1 л",
				productTypeId: freshMilk,
				typeSource: "rule",
			},
			"BG",
		);
		const chainId = await chainIdBySlug(database.db, "BG", "kaufland");
		const butter = await typeId("butter-125-250g");
		fake.answer = (req) =>
			JSON.stringify({
				products: sent(req).products.map((p) => ({
					id: p.id,
					type_id: butter,
					brand: "Верея",
					size_quantity: 1000,
					size_unit: "ml",
				})),
			});
		await expect(
			assignTypes(database.db, createClaudeClient(fake.settings), { chainId }),
		).rejects.toBeInstanceOf(AssignError);
		const sentProduct = sent(fake.requests[0] as ChatRequest).products[0];
		expect(sentProduct).toMatchObject({ id, fixed_type_id: freshMilk });
		expect(sent(fake.requests[0] as ChatRequest).language).toBe("bg");
		const [untouched] = await database.db
			.select()
			.from(product)
			.where(eq(product.id, id ?? ""));
		expect(untouched?.typeAssignedAt).toBeNull();
		fake.answer = answerAll(butter);
		await assignTypes(database.db, createClaudeClient(fake.settings), {
			chainId,
		});
		const [kept] = await database.db
			.select()
			.from(product)
			.where(eq(product.id, id ?? ""));
		expect(kept).toMatchObject({
			productTypeId: freshMilk,
			typeSource: "rule",
			brand: "Tesco",
		});
	});

	test.each([
		[
			"an unknown Product id",
			(p: SentProduct[]) => [
				...p.map((x) => ({ id: x.id, type_id: null as string | null })),
				{ id: "00000000-0000-4000-8000-00000000abcd", type_id: null },
			],
		],
		[
			"a missing Product",
			(p: SentProduct[]) =>
				p.slice(1).map((x) => ({ id: x.id, type_id: null as string | null })),
		],
	])("%s fails the whole batch", async (_, shape) => {
		const ids = await addProducts("ocado", 2);
		const milk = await typeId("semi-skimmed-milk-2-pints");
		fake.answer = (req) =>
			JSON.stringify({
				products: shape(sent(req).products).map((x) => ({
					...x,
					type_id: x.type_id ?? milk,
				})),
			});
		await expect(
			assignTypes(database.db, createClaudeClient(fake.settings), {
				chainId: await chainIdBySlug(database.db, "GB", "ocado"),
			}),
		).rejects.toBeInstanceOf(AssignError);
		const rows = await database.db
			.select()
			.from(product)
			.where(inArray(product.id, ids));
		expect(rows.every((r) => r.typeAssignedAt === null)).toBe(true);
		await database.db
			.update(product)
			.set({ typeAssignedAt: new Date() })
			.where(inArray(product.id, ids));
	});
});
