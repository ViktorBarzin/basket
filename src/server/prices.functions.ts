/**
 * Server functions for the price pages (contracts/ui.md). Each one needs a
 * signed-in member. Safe to import from components: Start replaces each
 * handler with an RPC stub in the client bundle.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseStatus } from "@tanstack/react-start/server";
import { ApiError } from "@viktorbarzin/runtime";
import { z } from "zod";

import { isIsoDate } from "#/lib/dates";
import { requireMember } from "./auth.server";
import { listSourceStatuses } from "./collect/status.server";
import { pool } from "./db.server";
import { getProductDetail } from "./prices/product.server";
import { getTypeComparison as comparisonIn } from "./prices/query.server";
import { listWatchedStores } from "./prices/stores.server";
import { searchTypes as searchTypesIn } from "./prices/types.server";

const countryInput = z.enum(["GB", "BG"]);

/**
 * The signed-in member, or a 401 or 403. Start sends an error a function
 * throws with status 200 in its RPC envelope; setting the status keeps the
 * HTTP answer honest for proxies, logs and metrics.
 */
async function member() {
	try {
		return await requireMember(getRequest());
	} catch (err) {
		if (err instanceof ApiError) setResponseStatus(err.status);
		throw err;
	}
}

/** Product types by name, in either language, for one Country. */
export const searchTypes = createServerFn({ method: "GET" })
	.validator(z.object({ country: countryInput, q: z.string().max(100) }))
	.handler(async ({ data }) => {
		await member();
		return searchTypesIn(pool.getDb(), data);
	});

/**
 * One Product type's Prices in one Country: ranked rows within the size
 * band, stale rows and rows outside the band apart, and the Stores the
 * Store picker offers (BG: Stores in a watched settlement). Null for an
 * unknown type. With `storeId`, that Store's Prices and the Chain-wide
 * Online prices.
 */
export const getTypeComparison = createServerFn({ method: "GET" })
	.validator(
		z.object({
			typeId: z.uuid(),
			country: countryInput,
			storeId: z.uuid().optional(),
			date: z.string().refine(isIsoDate, "an ISO date").optional(),
		}),
	)
	.handler(async ({ data }) => {
		await member();
		const db = pool.getDb();
		const comparison = await comparisonIn(db, {
			typeId: data.typeId,
			country: data.country,
			...(data.storeId ? { storeId: data.storeId } : {}),
			...(data.date ? { date: data.date } : {}),
		});
		if (!comparison) return null;
		const stores =
			data.country === "BG"
				? await listWatchedStores(db, { country: data.country })
				: [];
		return { ...comparison, stores };
	});

/** One Product, its Chain and type, and every Price interval it has had. */
export const getProduct = createServerFn({ method: "GET" })
	.validator(z.object({ productId: z.uuid() }))
	.handler(async ({ data }) => {
		await member();
		return getProductDetail(pool.getDb(), data.productId);
	});

/** Every Source with its status, last good run and last stop reason. */
export const listSources = createServerFn({ method: "GET" })
	.validator(z.object({ country: countryInput.optional() }))
	.handler(async ({ data }) => {
		await member();
		const rows = await listSourceStatuses(pool.getDb(), {
			...(data.country ? { country: data.country } : {}),
		});
		return rows.map((s) => ({
			slug: s.slug,
			chain: s.chain,
			country: s.country,
			kind: s.kind,
			status: s.status,
			freshnessDays: s.freshnessDays,
			lastGoodRunAt: s.lastGoodRunAt?.toISOString() ?? null,
			lastOutcome: s.lastOutcome,
			lastRunAt: s.lastRunAt?.toISOString() ?? null,
			stopReason: s.stopReason,
			stopStatus: s.stopStatus,
		}));
	});
