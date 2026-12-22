/**
 * Split data for the e2e stack (Bun): `src/test/split-seed.ts` against the
 * stack's database for one mock user's `sub` (003 tasks T023).
 */
import type { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { z } from "zod";

import * as schema from "../src/server/db/schema.server";
import { type SplitSeed, seedSplit } from "../src/test/split-seed";

export const SplitSeedBody = z.object({
	sub: z.string().min(1),
	myStores: z.array(z.enum(["A", "B", "C"])).optional(),
	clubcard: z.boolean().optional(),
	coffee: z.boolean().optional(),
});

export async function seedSplitFor(
	client: SQL,
	body: z.infer<typeof SplitSeedBody>,
): Promise<SplitSeed> {
	return seedSplit(drizzle({ client, schema }), {
		ownerSub: body.sub,
		...(body.myStores ? { myStores: body.myStores } : {}),
		...(body.clubcard ? { clubcard: true } : {}),
		...(body.coffee ? { coffee: true } : {}),
	});
}
