/**
 * Claude in fixtures mode (`bun run collect --fixtures`): every call is
 * answered from the adapter's saved answer in `fixtures/claude-<model>.json`,
 * so a fixtures run makes no Claude call. With no saved answer the call
 * fails, as claude-agent-service would.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { type ClaudeClient, ClaudeError } from "../claude/client.server";

export function fixtureClaude(dir: string): ClaudeClient {
	return {
		async completeJson(call) {
			const file = join(dir, `claude-${call.model}.json`);
			if (!existsSync(file))
				throw new ClaudeError(`fixtures mode: no saved answer at ${file}`);
			const parsed = call.schema.safeParse(
				JSON.parse(await readFile(file, "utf8")),
			);
			if (!parsed.success)
				throw new ClaudeError(
					`fixtures mode: ${file} does not match the call's schema`,
				);
			return parsed.data;
		},
	};
}
