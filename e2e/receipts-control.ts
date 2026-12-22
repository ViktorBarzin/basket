/**
 * Receipts and the Due list in the e2e stack (Bun): the S3 stand-in, the
 * fake claude-agent-service, and the Receipt jobs on pg-boss in this
 * process, as the worker runs them. The specs pick the read fixture for
 * the next Receipt; the match answer gives each line a seeded Product type
 * by its name. Purchases and Receipts can also be written straight into
 * the database for the Due list and ownership specs.
 */
import type { SQL } from "bun";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { PgBoss } from "pg-boss";
import { z } from "zod";

import { addDays, todayIn } from "../src/lib/dates";
import { createClaudeClient } from "../src/server/claude/client.server";
import { bossOptions } from "../src/server/collect/worker.server";
import * as schema from "../src/server/db/schema.server";
import { startReceiptJobs } from "../src/server/receipts/worker.server";
import {
	type ChatRequest,
	type FakeClaude,
	startFakeClaude,
	userMessage,
} from "../src/test/fake-claude.server";
import { type FakeS3, startFakeS3 } from "../src/test/fake-s3.server";
import {
	buy,
	chainId,
	fixture,
	makeReceipt,
	makeStore,
	typeId,
} from "../src/test/receipts-data.server";

const MatchInput = z.object({
	types: z.array(z.object({ id: z.string(), name: z.string() })),
	lines: z.array(z.object({ index: z.number(), name: z.string() })),
});

/** Line words to the seeded type a fake match gives them. */
const MATCH_WORDS: ReadonlyArray<[RegExp, string]> = [
	[/MILK/i, "semi-skimmed milk, 2 pints"],
	[/BREAD|SOURDOUGH|LOAF/i, "white sliced bread, 800 g"],
];

export interface ReceiptsControl {
	s3: FakeS3;
	claude: FakeClaude;
	/** The S3_* and CLAUDE_* variables for the server. */
	env: Record<string, string>;
	setReadFixture(name: string): void;
	calls(): { read: number; match: number };
	stop(): Promise<void>;
}

function matchAnswer(req: ChatRequest): string {
	const input = MatchInput.parse(userMessage(req));
	const byName = new Map(input.types.map((t) => [t.name, t.id]));
	const fallback = input.types[0]?.id ?? null;
	return JSON.stringify({
		lines: input.lines.map((line) => {
			const word = MATCH_WORDS.find(([pattern]) => pattern.test(line.name));
			return {
				index: line.index,
				product_id: null,
				type_id: (word ? byName.get(word[1]) : undefined) ?? fallback,
				new_type: null,
			};
		}),
	});
}

export async function startReceipts(
	client: SQL,
	databaseUrl: string,
): Promise<ReceiptsControl> {
	const s3 = startFakeS3("basket-e2e");
	let readFixture = "read-tesco.json";
	const claude = startFakeClaude((req) =>
		req.body.model === "haiku" ? matchAnswer(req) : fixture(readFixture),
	);
	// The jobs in this process read the bucket from the env, as the worker does.
	Object.assign(process.env, s3.env);
	const db = drizzle({ client, schema });
	const boss = new PgBoss(
		bossOptions({ url: databaseUrl, passwordFile: null }),
	);
	await boss.start();
	await startReceiptJobs({
		boss,
		db,
		claude: createClaudeClient(claude.settings, { timeoutMs: 5000 }),
	});
	return {
		s3,
		claude,
		env: {
			...s3.env,
			CLAUDE_AGENT_URL: claude.url,
			CLAUDE_AGENT_TOKEN: claude.token,
		},
		setReadFixture: (name) => {
			readFixture = name;
		},
		calls: () => ({
			read: claude.requests.filter((r) => r.body.model !== "haiku").length,
			match: claude.requests.filter((r) => r.body.model === "haiku").length,
		}),
		stop: async () => {
			await boss.stop({ graceful: false });
			claude.stop();
			s3.stop();
		},
	};
}

/** A `/seed-due` body: the Product type by slug. */
export const DueSeed = z.object({
	sub: z.string().min(1),
	country: z.enum(["GB", "BG"]),
	type: z.string().min(1),
	daysAgo: z.array(z.number().int().min(0)).min(1),
	amountMinor: z.number().int().positive().optional(),
});
export type DueSeed = z.infer<typeof DueSeed>;

const STORES: Record<
	"GB" | "BG",
	{ chain: string; name: string; city: string }
> = {
	GB: { chain: "tesco", name: "Shoreditch E2E", city: "London" },
	BG: { chain: "kaufland", name: "Mladost E2E", city: "Sofia" },
};
const storeIds = new Map<string, string>();

async function e2eStore(client: SQL, country: "GB" | "BG"): Promise<string> {
	const found = storeIds.get(country);
	if (found) return found;
	const db = drizzle({ client, schema });
	const spec = STORES[country];
	const id = await makeStore(db, {
		chainId: await chainId(db, country, spec.chain),
		name: spec.name,
		city: spec.city,
	});
	storeIds.set(country, id);
	return id;
}

/** Confirmed Purchases of one type, one Receipt a day, ending `daysAgo` before today. */
export async function seedDue(client: SQL, seed: DueSeed): Promise<void> {
	const db = drizzle({ client, schema });
	await buy(db, {
		ownerSub: seed.sub,
		storeId: await e2eStore(client, seed.country),
		countryCode: seed.country,
		typeId: await typeId(db, seed.type),
		today: todayIn(seed.country === "BG" ? "Europe/Sofia" : "Europe/London"),
		daysAgo: seed.daysAgo,
		amountMinor: seed.amountMinor ?? 150,
	});
}

/** A Receipt as the read job leaves it, with Tesco lines in the shop's wording. */
export async function seedReceipt(
	client: SQL,
	sub: string,
): Promise<{ receiptId: string }> {
	const db = drizzle({ client, schema });
	const storeId = await e2eStore(client, "GB");
	const [store] = await db
		.select({ chainId: schema.store.chainId })
		.from(schema.store)
		.where(eq(schema.store.id, storeId));
	const milk = await typeId(db, "semi-skimmed-milk-2-pints");
	const { receiptId } = await makeReceipt(db, {
		ownerSub: sub,
		storeId,
		chainId: store?.chainId ?? null,
		purchasedAt: new Date(`${addDays(todayIn("Europe/London"), -1)}T12:00:00Z`),
		totalMinor: 175,
		lines: [
			{
				name: "TESCO SEMI SKIM MILK 4PT",
				amountMinor: 175,
				productTypeId: milk,
			},
		],
	});
	return { receiptId };
}
