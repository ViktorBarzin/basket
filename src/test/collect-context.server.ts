/**
 * The CollectContext fields a parser test does not use: a database that is
 * never connected (Bun SQL connects on the first query, which here fails),
 * egress `direct` and a Claude client that refuses every call. Spread it
 * into a context built by hand: `adapter.collect({ ...parserContext(), ... })`.
 */
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";

import { type ClaudeClient, ClaudeError } from "#/server/claude/client.server";
import * as schema from "#/server/db/schema.server";
import type { CollectContext } from "#/server/sources/types.server";

export const noClaude: ClaudeClient = {
	completeJson: () =>
		Promise.reject(new ClaudeError("no Claude call in a parser test")),
};

export function parserContext(
	claude: ClaudeClient = noClaude,
): Pick<CollectContext<unknown>, "db" | "runId" | "egress" | "claude"> {
	return {
		db: drizzle({
			client: new SQL("postgres://parser-test@127.0.0.1:1/none"),
			schema,
		}),
		runId: "00000000-0000-0000-0000-000000000000",
		egress: "direct",
		claude,
	};
}
