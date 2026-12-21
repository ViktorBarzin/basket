/**
 * Server functions for the price pages (contracts/ui.md). Each one needs a
 * signed-in member. Safe to import from components: Start replaces each
 * handler with an RPC stub in the client bundle.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireMember } from "./auth.server";
import { pool } from "./db.server";
import { searchTypes as searchTypesIn } from "./prices/types.server";

const countryInput = z.enum(["GB", "BG"]);

/** Product types by name, in the Shopper's language, for one Country. */
export const searchTypes = createServerFn({ method: "GET" })
	.validator(z.object({ country: countryInput, q: z.string().max(100) }))
	.handler(async ({ data }) => {
		await requireMember(getRequest());
		return searchTypesIn(pool.getDb(), data);
	});
