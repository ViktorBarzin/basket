/**
 * A fake claude-agent-service for tests (001, 002 and 004 share it): a local
 * Bun server on /v1/chat/completions that records each request and answers
 * from a script. No test calls the real service.
 */
import type { Server } from "bun";

export interface ChatRequest {
	authorization: string | null;
	body: {
		model: string;
		no_tools: boolean;
		messages: { role: string; content: unknown }[];
	};
}

/** The text of the request's user message, parsed as JSON when it is JSON. */
export function userMessage(req: ChatRequest): unknown {
	const content = req.body.messages.find((m) => m.role === "user")?.content;
	if (typeof content !== "string") return content;
	try {
		return JSON.parse(content);
	} catch {
		return content;
	}
}

export type Answer = (
	req: ChatRequest,
) => string | Response | Promise<string | Response>;

export interface FakeClaude {
	url: string;
	token: string;
	settings: { url: string; token: string };
	requests: ChatRequest[];
	answer: Answer;
	stop(): void;
}

/** Wraps `content` the way chat completions do. */
export function chatAnswer(content: string): Response {
	return Response.json({
		id: "fake",
		object: "chat.completion",
		choices: [
			{
				index: 0,
				message: { role: "assistant", content },
				finish_reason: "stop",
			},
		],
	});
}

export function startFakeClaude(answer: Answer = () => "{}"): FakeClaude {
	const token = "fake-claude-token";
	const fake: FakeClaude = {
		url: "",
		token,
		settings: { url: "", token },
		requests: [],
		answer,
		stop: () => server.stop(true),
	};
	const server: Server<undefined> = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			if (new URL(request.url).pathname !== "/v1/chat/completions")
				return new Response("not found", { status: 404 });
			const req: ChatRequest = {
				authorization: request.headers.get("authorization"),
				body: (await request.json()) as ChatRequest["body"],
			};
			fake.requests.push(req);
			const out = await fake.answer(req);
			return typeof out === "string" ? chatAnswer(out) : out;
		},
	});
	fake.url = `http://127.0.0.1:${server.port}`;
	fake.settings = { url: fake.url, token };
	return fake;
}
