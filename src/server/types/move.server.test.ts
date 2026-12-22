/**
 * A Shopper moves a Product to another Product type (type.shopper-corrects)
 * against a real Postgres (TEST_DATABASE_URL), and the move survives the
 * next collection and types.assign (type.correction-sticks).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ApiError } from "@viktorbarzin/runtime";
import { SQL } from "bun";
import { and, eq, isNull } from "drizzle-orm";

import { app } from "#/app.config";
import { priceKeys, typeKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import {
	chainPrice,
	fakeAdapter,
	noRoutes,
	yieldAll,
} from "#/test/fake-adapter.server";
import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import { createClaudeClient } from "../claude/client.server";
import { runSource } from "../collect/run.server";
import { product, productType, typeCorrection } from "../db/schema.server";
import { chainIdBySlug } from "../db/seed.server";
import { assignTypes } from "./assign.server";
import { moveProductType } from "./move.server";

let database: SeededDatabase;
let listen: SQL;
let fake: FakeClaude;
const events: { to: string | null; event: { keys: unknown[] } }[] = [];

beforeAll(async () => {
	fake = startFakeClaude();
	if (!testAdminUrl) return;
	database = await seededTestDatabase("move_type_test");
	listen = new SQL({ url: database.url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload)),
	);
}, 60_000);

afterAll(async () => {
	fake.stop();
	if (!testAdminUrl) return;
	await listen?.close();
	await database?.drop();
});

async function typeId(slug: string): Promise<string> {
	const [row] = await database.db
		.select({ id: productType.id })
		.from(productType)
		.where(eq(productType.slug, slug));
	if (!row) throw new Error(slug);
	return row.id;
}

/** Collects one Asda Product through the run engine, typed by a fixed hint. */
async function collect(code: string, hintTypeId: string, forDate: string) {
	return runSource({
		db: database.db,
		adapter: fakeAdapter("asda-algolia", () =>
			yieldAll([
				chainPrice(code, 180, {
					name: "Yazoo Strawberry Milk Drink 1L",
					typeHint: { productTypeId: hintTypeId, fixed: true },
				}),
			]),
		),
		forDate,
		mode: { kind: "fixtures", dir: "/nonexistent" },
		routes: noRoutes,
		activeTypes: [],
	});
}

async function productByCode(code: string) {
	const chainId = await chainIdBySlug(database.db, "GB", "asda");
	const [row] = await database.db
		.select()
		.from(product)
		.where(
			and(
				eq(product.chainId, chainId),
				eq(product.code, code),
				isNull(product.supersededBy),
			),
		);
	if (!row) throw new Error(code);
	return row;
}

async function eventually(check: () => boolean): Promise<void> {
	for (let i = 0; i < 50 && !check(); i += 1) await Bun.sleep(20);
}

describe.skipIf(!testAdminUrl)("moving a Product to another type", () => {
	test("type.shopper-corrects: a move sets type_source shopper, writes a type_correction and publishes typeKeys.all and priceKeys.all to null", async () => {
		const milk = await typeId("semi-skimmed-milk-2-pints");
		const butter = await typeId("butter-250g");
		await collect("mv-1", milk, "2026-12-20");
		const before = await productByCode("mv-1");
		expect(before.productTypeId).toBe(milk);
		events.length = 0;

		const moved = await moveProductType(database.db, {
			productId: before.id,
			to: { typeId: butter },
			shopperSub: "sub-anna",
		});
		expect(moved).toEqual({ productId: before.id, typeId: butter });

		const after = await productByCode("mv-1");
		expect(after).toMatchObject({
			productTypeId: butter,
			typeSource: "shopper",
		});
		const audit = await database.db
			.select()
			.from(typeCorrection)
			.where(eq(typeCorrection.productId, before.id));
		expect(audit).toEqual([
			expect.objectContaining({
				fromTypeId: milk,
				toTypeId: butter,
				shopperSub: "sub-anna",
			}),
		]);
		await eventually(() => events.some((e) => e.to === null));
		expect(events.find((e) => e.to === null)?.event.keys).toEqual([
			[...typeKeys.all],
			[...priceKeys.all],
		]);
	});

	test("type.shopper-corrects: a move to a new type creates it with origin shopper", async () => {
		const milk = await typeId("semi-skimmed-milk-2-pints");
		await collect("mv-2", milk, "2026-12-20");
		const row = await productByCode("mv-2");
		const moved = await moveProductType(database.db, {
			productId: row.id,
			to: {
				newType: {
					nameEn: "flavoured milk drink, 1 L",
					nameBg: "ароматизирана млечна напитка, 1 л",
					unit: "ml",
					bandMin: 750,
					bandMax: 1250,
				},
			},
			shopperSub: "sub-anna",
		});
		const [created] = await database.db
			.select()
			.from(productType)
			.where(eq(productType.id, moved.typeId));
		expect(created).toMatchObject({
			slug: "flavoured-milk-drink-1-l",
			nameEn: "flavoured milk drink, 1 L",
			unit: "ml",
			bandMin: 750,
			bandMax: 1250,
			origin: "shopper",
		});
		expect(await productByCode("mv-2")).toMatchObject({
			productTypeId: moved.typeId,
			typeSource: "shopper",
		});
	});

	test("type.shopper-corrects: an unknown Product is a 404, an unknown type a 400, the same type a 409, and nothing is written", async () => {
		const milk = await typeId("semi-skimmed-milk-2-pints");
		await collect("mv-3", milk, "2026-12-20");
		const row = await productByCode("mv-3");
		const status = (p: Promise<unknown>) =>
			p.then(
				() => 0,
				(err: unknown) => (err instanceof ApiError ? err.status : -1),
			);
		expect(
			await status(
				moveProductType(database.db, {
					productId: "00000000-0000-4000-8000-000000000001",
					to: { typeId: milk },
					shopperSub: "sub-anna",
				}),
			),
		).toBe(404);
		expect(
			await status(
				moveProductType(database.db, {
					productId: row.id,
					to: { typeId: "00000000-0000-4000-8000-000000000002" },
					shopperSub: "sub-anna",
				}),
			),
		).toBe(400);
		expect(
			await status(
				moveProductType(database.db, {
					productId: row.id,
					to: { typeId: milk },
					shopperSub: "sub-anna",
				}),
			),
		).toBe(409);
		expect(await productByCode("mv-3")).toMatchObject({
			productTypeId: milk,
			typeSource: "rule",
		});
		expect(
			await database.db
				.select()
				.from(typeCorrection)
				.where(eq(typeCorrection.productId, row.id)),
		).toEqual([]);
	});

	test("type.correction-sticks: rerunning the Source's collect and types.assign afterwards keeps the Shopper's type", async () => {
		const milk = await typeId("semi-skimmed-milk-2-pints");
		const butter = await typeId("butter-250g");
		await collect("mv-4", milk, "2026-12-20");
		const row = await productByCode("mv-4");
		await moveProductType(database.db, {
			productId: row.id,
			to: { typeId: butter },
			shopperSub: "sub-anna",
		});
		// The next daily run sees the Product again with its fixed hint.
		await collect("mv-4", milk, "2026-12-21");
		fake.requests.length = 0;
		fake.answer = (req) => {
			const body = JSON.parse(
				String(req.body.messages.find((m) => m.role === "user")?.content),
			) as { products: { id: string }[] };
			return JSON.stringify({
				products: body.products.map((p) => ({ id: p.id, type_id: milk })),
			});
		};
		await assignTypes(database.db, createClaudeClient(fake.settings), {
			chainId: row.chainId,
		});
		const sentIds = fake.requests.flatMap((r) => {
			const body = JSON.parse(
				String(r.body.messages.find((m) => m.role === "user")?.content),
			) as { products: { id: string }[] };
			return body.products.map((p) => p.id);
		});
		expect(sentIds).not.toContain(row.id);
		expect(await productByCode("mv-4")).toMatchObject({
			productTypeId: butter,
			typeSource: "shopper",
		});
	});
});
