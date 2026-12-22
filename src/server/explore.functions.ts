/**
 * Explore server functions for the UI (specs/004-explore/contracts/ui.md).
 * Each needs a signed-in member, who is their own Shopper. `runViewFn` calls
 * the same `runView` as `/api/v1/query` and the MCP tools, so the browser
 * and an agent get the same rows (outcome.agent-matches-ui).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { CountryCode, ViewSchema } from "#/lib/view";
import { sessionShopper, withStatus } from "./agent/session.server";
import { pool } from "./db.server";
import { getCatalog as catalogIn } from "./explore/catalog.server";
import { typeHistory } from "./explore/history.server";
import { runView, todayByCountry } from "./explore/run-view.server";
import { searchCatalog as searchIn } from "./explore/search.server";
import { listWatchedStores } from "./prices/stores.server";

/** One View's answer (contracts/view.md "ViewAnswer"). */
export const runViewFn = createServerFn({ method: "GET" })
	.validator(ViewSchema)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => runView(pool.getDb(), shopper, data));
	});

/** Every key a View filter takes: Countries, Chains, Categories, Sources, kinds, fields. */
export const getCatalog = createServerFn({ method: "GET" })
	.validator(z.object({ country: CountryCode.optional() }))
	.handler(async ({ data }) => {
		await sessionShopper();
		return catalogIn(pool.getDb(), {
			...(data.country ? { country: data.country } : {}),
		});
	});

/** Products and Product types by name, in Bulgarian or English (explore.search). */
export const searchCatalog = createServerFn({ method: "GET" })
	.validator(
		z.object({
			q: z.string().min(1).max(80),
			country: CountryCode.optional(),
			limit: z.number().int().min(1).max(50).optional(),
		}),
	)
	.handler(async ({ data }) => {
		await sessionShopper();
		return searchIn(pool.getDb(), {
			q: data.q,
			...(data.country ? { country: data.country } : {}),
			...(data.limit ? { limit: data.limit } : {}),
		});
	});

/** Each Chain's lowest in-band unit price per day for one Product type (explore.product-type-page). */
export const getTypeHistory = createServerFn({ method: "GET" })
	.validator(
		z.object({
			typeId: z.uuid(),
			country: CountryCode,
			days: z.number().int().min(7).max(365).optional(),
		}),
	)
	.handler(async ({ data }) => {
		await sessionShopper();
		return typeHistory(pool.getDb(), {
			typeId: data.typeId,
			country: data.country,
			days: data.days ?? 90,
			today: todayByCountry()[data.country],
		});
	});

/** The Stores the Store filter offers: Bulgarian Stores in a watched settlement. */
export const listExploreStores = createServerFn({ method: "GET" })
	.validator(z.object({ country: CountryCode }))
	.handler(async ({ data }) => {
		await sessionShopper();
		return listWatchedStores(pool.getDb(), { country: data.country });
	});
