/**
 * The only way Basket calls Claude: claude-agent-service's chat completions
 * endpoint (contracts/claude-calls.md, research R10). No new spend: the
 * service runs on Viktor's existing Claude access. Each answer's first JSON
 * value is parsed with zod; a malformed answer, a non-200 or the 180 s
 * timeout throws ClaudeError, and the job that called fails (pg-boss retries
 * it once after 10 minutes).
 */
import type { z } from "zod";

import { type ClaudeAgentSettings, claudeAgentSettings } from "../env.server";

export const CLAUDE_TIMEOUT_MS = 180_000;

export type ContentPart =
	| { type: "text"; text: string }
	| { type: "image_url"; image_url: { url: string } };

export class ClaudeError extends Error {
	constructor(
		message: string,
		readonly status: number | null = null,
	) {
		super(message);
		this.name = "ClaudeError";
	}
}

/**
 * The service answered, but not with what was asked: no JSON, no content,
 * or JSON that does not match the schema. The same request may well work
 * with other input, so a batch caller may split it; a plain ClaudeError
 * (unreachable, non-200, timeout) is a fault of the service.
 */
export class ClaudeAnswerError extends ClaudeError {
	constructor(message: string) {
		super(message);
		this.name = "ClaudeAnswerError";
	}
}

export interface CompleteJson<T> {
	model: "haiku" | "sonnet" | "opus";
	/** States the JSON shape of the answer. */
	system: string;
	user: string | ContentPart[];
	schema: z.ZodType<T>;
	signal?: AbortSignal;
}

export interface ClaudeClient {
	completeJson<T>(call: CompleteJson<T>): Promise<T>;
}

/**
 * The first JSON object or array in `text`, which may wrap it in prose or a
 * code fence. Throws when there is none.
 */
export function firstJsonValue(text: string): unknown {
	for (let start = 0; start < text.length; start += 1) {
		const open = text[start];
		if (open !== "{" && open !== "[") continue;
		const close = open === "{" ? "}" : "]";
		let depth = 0;
		let inString = false;
		let escaped = false;
		for (let i = start; i < text.length; i += 1) {
			const ch = text[i];
			if (inString) {
				if (escaped) escaped = false;
				else if (ch === "\\") escaped = true;
				else if (ch === '"') inString = false;
				continue;
			}
			if (ch === '"') inString = true;
			else if (ch === open) depth += 1;
			else if (ch === close) {
				depth -= 1;
				if (depth === 0) {
					try {
						return JSON.parse(text.slice(start, i + 1));
					} catch {
						break;
					}
				}
			}
		}
	}
	throw new ClaudeAnswerError("answer holds no JSON value");
}

interface ChatAnswer {
	choices?: { message?: { content?: unknown } }[];
}

function contentOf(answer: ChatAnswer): string {
	const content = answer.choices?.[0]?.message?.content;
	if (typeof content === "string") return content;
	if (Array.isArray(content))
		return content
			.map((part) =>
				typeof part === "object" && part !== null && "text" in part
					? String((part as { text: unknown }).text)
					: "",
			)
			.join("");
	throw new ClaudeAnswerError("answer has no choices[0].message.content");
}

export function createClaudeClient(
	settings: ClaudeAgentSettings | null = claudeAgentSettings(),
	opts: { timeoutMs?: number } = {},
): ClaudeClient {
	return {
		async completeJson<T>(call: CompleteJson<T>): Promise<T> {
			if (settings === null)
				throw new ClaudeError(
					"CLAUDE_AGENT_URL and CLAUDE_AGENT_TOKEN are not set",
				);
			const timeout = AbortSignal.timeout(opts.timeoutMs ?? CLAUDE_TIMEOUT_MS);
			let res: Response;
			try {
				res = await fetch(`${settings.url}/v1/chat/completions`, {
					method: "POST",
					headers: {
						authorization: `Bearer ${settings.token}`,
						"content-type": "application/json",
					},
					body: JSON.stringify({
						model: call.model,
						no_tools: true,
						messages: [
							{ role: "system", content: call.system },
							{ role: "user", content: call.user },
						],
					}),
					signal: call.signal
						? AbortSignal.any([call.signal, timeout])
						: timeout,
				});
			} catch (err) {
				throw new ClaudeError(
					`claude-agent-service unreachable: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
			if (res.status !== 200)
				throw new ClaudeError(
					`claude-agent-service answered ${res.status}: ${(await res.text()).slice(0, 200)}`,
					res.status,
				);
			const answer = (await res.json()) as ChatAnswer;
			const parsed = call.schema.safeParse(firstJsonValue(contentOf(answer)));
			if (!parsed.success)
				throw new ClaudeAnswerError(
					`answer does not match the schema: ${parsed.error.message}`,
				);
			return parsed.data;
		},
	};
}
