/**
 * Shopper resolution and agent links (agent.token-required; research R9):
 * a session is its own Shopper, an unlinked token sees shared data only, a
 * one-time code links a token to the Shopper who made it.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AuthUser } from "@viktorbarzin/auth";
import { SQL } from "bun";
import { eq } from "drizzle-orm";

import { app } from "#/app.config";
import { agentKeys } from "#/lib/query-keys";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { agentLink } from "../db/schema.server";
import {
	CODE_ALPHABET,
	CODE_LENGTH,
	createLinkCode,
	listLinks,
	redeemLinkCode,
	resolveSessionShopper,
	resolveShopper,
	sessionSub,
	unlink,
} from "./shopper.server";

let database: SeededDatabase;
let listen: SQL;
const events: { to: string | null; event: { keys: unknown[] } }[] = [];

beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("agent_shopper_test");
	listen = new SQL({ url: database.url, max: 1, idleTimeout: 0 });
	await listen.listen(app.realtimeChannel, (payload) =>
		events.push(JSON.parse(payload)),
	);
}, 60_000);

afterAll(async () => {
	if (!testAdminUrl) return;
	await listen?.close();
	await database?.drop();
});

const session = (sub: string): AuthUser => ({
	sub,
	username: `${sub}@example.com`,
	via: "session",
	member: true,
	admin: false,
});
const token = (sub: string): AuthUser => ({
	sub,
	username: `${sub}-bot`,
	via: "token",
	member: true,
	admin: false,
});

async function eventFor(to: string): Promise<void> {
	for (let i = 0; i < 50; i++) {
		if (events.some((e) => e.to === to)) return;
		await Bun.sleep(20);
	}
	throw new Error(`no event for ${to}`);
}

describe.skipIf(!testAdminUrl)("Shopper resolution and agent links", () => {
	test("agent.token-required: a session user is their own Shopper with their own data", async () => {
		expect(await resolveShopper(database.db, session("anna"))).toEqual({
			sub: "anna",
			username: "anna@example.com",
			via: "session",
			linked: false,
			ownData: true,
		});
	});

	test("agent.token-required: an unlinked token sees shared data only", async () => {
		const who = await resolveShopper(database.db, token("bot-a"));
		expect(who.linked).toBe(false);
		expect(who.ownData).toBe(false);
		expect(who.sub).toBe("bot-a");
	});

	test("agent.token-required: a server function refuses a token with 403, linked or not", async () => {
		const { code } = await createLinkCode(database.db, "carla");
		await redeemLinkCode(
			database.db,
			{ sub: "bot-session", username: "bot-session-bot" },
			code,
		);
		for (const who of [token("bot-session"), token("bot-unlinked")]) {
			const refused = await resolveSessionShopper(database.db, who).then(
				() => null,
				(err: unknown) => err,
			);
			expect(refused).toMatchObject({ status: 403, code: "session_required" });
		}
		expect(
			(await resolveSessionShopper(database.db, session("carla"))).sub,
		).toBe("carla");
	});

	test("agent.token-required: a session-only /api route refuses a token with 403", () => {
		expect(sessionSub(session("anna"))).toBe("anna");
		expect(() => sessionSub(token("bot-a"))).toThrow(
			expect.objectContaining({ status: 403, code: "session_required" }),
		);
	});

	test("agent.token-required: a code links a token to the Shopper who made it, once", async () => {
		const { code, expiresAt } = await createLinkCode(database.db, "anna");
		expect(code).toHaveLength(CODE_LENGTH);
		expect([...code].every((c) => CODE_ALPHABET.includes(c))).toBe(true);
		expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);

		events.length = 0;
		const lower = `${code.slice(0, 4).toLowerCase()}-${code.slice(4)}`;
		expect(
			await redeemLinkCode(
				database.db,
				{ sub: "bot-a", username: "bot-a-bot" },
				lower,
			),
		).toEqual({ ownerSub: "anna" });
		await eventFor("anna");
		expect(events.find((e) => e.to === "anna")?.event.keys).toEqual([
			agentKeys.all,
		]);

		const who = await resolveShopper(database.db, token("bot-a"));
		expect(who).toEqual({
			sub: "anna",
			username: "bot-a-bot",
			via: "token",
			linked: true,
			ownData: true,
		});

		await expect(
			redeemLinkCode(database.db, { sub: "bot-b", username: "b" }, code),
		).rejects.toMatchObject({ status: 400, code: "link_code_invalid" });
	});

	test("agent.token-required: an expired or wrong code links nothing", async () => {
		const then = new Date(Date.now() - 11 * 60_000);
		const { code } = await createLinkCode(database.db, "anna", then);
		await expect(
			redeemLinkCode(database.db, { sub: "bot-c", username: "c" }, code),
		).rejects.toMatchObject({ code: "link_code_invalid" });
		await expect(
			redeemLinkCode(database.db, { sub: "bot-c", username: "c" }, "ZZZZZZZZ"),
		).rejects.toMatchObject({ code: "link_code_invalid" });
		expect((await resolveShopper(database.db, token("bot-c"))).linked).toBe(
			false,
		);
	});

	test("agent.token-required: a fourth open code replaces the oldest", async () => {
		const codes: string[] = [];
		for (let i = 0; i < 4; i++)
			codes.push(
				(
					await createLinkCode(
						database.db,
						"ben",
						new Date(Date.now() + i * 1000),
					)
				).code,
			);
		await expect(
			redeemLinkCode(
				database.db,
				{ sub: "bot-d", username: "d" },
				codes[0] ?? "",
			),
		).rejects.toMatchObject({ code: "link_code_invalid" });
		expect(
			await redeemLinkCode(
				database.db,
				{ sub: "bot-d", username: "d" },
				codes[3] ?? "",
				new Date(Date.now() + 5000),
			),
		).toEqual({ ownerSub: "ben" });
	});

	test("agent.token-required: last use moves at most once an hour", async () => {
		await resolveShopper(database.db, token("bot-a"));
		const [first] = await database.db
			.select()
			.from(agentLink)
			.where(eq(agentLink.agentSub, "bot-a"));
		await resolveShopper(database.db, token("bot-a"));
		const [second] = await database.db
			.select()
			.from(agentLink)
			.where(eq(agentLink.agentSub, "bot-a"));
		expect(first?.lastUsedAt).toBeInstanceOf(Date);
		expect(second?.lastUsedAt?.getTime()).toBe(first?.lastUsedAt?.getTime());
	});

	test("agent.token-required: only the owner unlinks an agent", async () => {
		expect(
			(await listLinks(database.db, "anna")).map((l) => l.agentSub),
		).toEqual(["bot-a"]);
		expect(await unlink(database.db, "ben", "bot-a")).toHaveLength(1);
		expect((await resolveShopper(database.db, token("bot-a"))).linked).toBe(
			true,
		);
		expect(await unlink(database.db, "anna", "bot-a")).toEqual([]);
		expect((await resolveShopper(database.db, token("bot-a"))).ownData).toBe(
			false,
		);
	});
});
