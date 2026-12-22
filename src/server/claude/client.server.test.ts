import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";

import { type FakeClaude, startFakeClaude } from "#/test/fake-claude.server";
import {
	ClaudeAnswerError,
	ClaudeError,
	createClaudeClient,
	firstJsonValue,
} from "./client.server";

let fake: FakeClaude;
beforeAll(() => {
	fake = startFakeClaude();
});
afterAll(() => fake.stop());

const schema = z.object({ products: z.array(z.object({ id: z.string() })) });

describe("Claude client", () => {
	test("sends chat completions with the Bearer token, no_tools and the model", async () => {
		fake.requests.length = 0;
		fake.answer = () => '{"products":[{"id":"a"}]}';
		const client = createClaudeClient(fake.settings);
		const out = await client.completeJson({
			model: "haiku",
			system: "Answer JSON.",
			user: '{"products":[]}',
			schema,
		});
		expect(out).toEqual({ products: [{ id: "a" }] });
		expect(fake.requests).toHaveLength(1);
		expect(fake.requests[0]).toMatchObject({
			authorization: `Bearer ${fake.token}`,
			body: {
				model: "haiku",
				no_tools: true,
				messages: [
					{ role: "system", content: "Answer JSON." },
					{ role: "user", content: '{"products":[]}' },
				],
			},
		});
	});

	test("takes the first JSON value from prose or a code fence", async () => {
		fake.answer = () =>
			'Here you go:\n```json\n{"products":[{"id":"b, with } brace"}]}\n```\nand {"other":1}';
		const out = await createClaudeClient(fake.settings).completeJson({
			model: "haiku",
			system: "",
			user: "",
			schema,
		});
		expect(out.products[0]?.id).toBe("b, with } brace");
		expect(firstJsonValue("x [1, 2] y")).toEqual([1, 2]);
		expect(() => firstJsonValue("no json here")).toThrow(ClaudeError);
	});

	test("a malformed answer throws a ClaudeAnswerError, which a caller can tell from a service fault", async () => {
		fake.answer = () => '{"products":"nope"}';
		await expect(
			createClaudeClient(fake.settings).completeJson({
				model: "haiku",
				system: "",
				user: "",
				schema,
			}),
		).rejects.toBeInstanceOf(ClaudeAnswerError);
		fake.answer = () => "I cannot help with that.";
		await expect(
			createClaudeClient(fake.settings).completeJson({
				model: "haiku",
				system: "",
				user: "",
				schema,
			}),
		).rejects.toBeInstanceOf(ClaudeAnswerError);
		fake.answer = () => new Response("busy", { status: 503 });
		const fault = await createClaudeClient(fake.settings)
			.completeJson({ model: "haiku", system: "", user: "", schema })
			.catch((e: unknown) => e);
		expect(fault).toBeInstanceOf(ClaudeError);
		expect(fault).not.toBeInstanceOf(ClaudeAnswerError);
	});

	test("a 503 throws with its status", async () => {
		fake.answer = () => new Response("busy", { status: 503 });
		const err = await createClaudeClient(fake.settings)
			.completeJson({ model: "haiku", system: "", user: "", schema })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ClaudeError);
		expect((err as ClaudeError).status).toBe(503);
	});

	test("the timeout aborts the call", async () => {
		fake.answer = async () => {
			await Bun.sleep(500);
			return '{"products":[]}';
		};
		const started = Date.now();
		const err = await createClaudeClient(fake.settings, { timeoutMs: 100 })
			.completeJson({ model: "haiku", system: "", user: "", schema })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ClaudeError);
		expect(Date.now() - started).toBeLessThan(450);
	});

	test("with no settings it throws without a call", async () => {
		fake.requests.length = 0;
		await expect(
			createClaudeClient(null).completeJson({
				model: "haiku",
				system: "",
				user: "",
				schema,
			}),
		).rejects.toBeInstanceOf(ClaudeError);
		expect(fake.requests).toHaveLength(0);
	});
});
