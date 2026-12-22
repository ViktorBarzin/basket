/**
 * My stores, Loyalty cards and the Split settings for the signed-in Shopper
 * (specs/003-split contracts/ui.md). Thin calls into
 * `split/my-stores.server.ts`; each write publishes `storeKeys` and
 * `splitKeys` to the owner's topic.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sessionShopper, withStatus } from "./agent/session.server";
import { pool } from "./db.server";
import { webJobs } from "./jobs.server";
import {
	addMyStore as add,
	addUkStore,
	listMyStores as list,
	removeMyStore as remove,
	searchStores as search,
	setLoyaltyCard as setCard,
	setSplitSettings as setSettings,
	listSettlements as settlements,
} from "./split/my-stores.server";

const Country = z.enum(["GB", "BG"]);

export const listMyStores = createServerFn({ method: "GET" })
	.validator(z.object({ country: Country }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return list(pool.getDb(), shopper.sub, data.country);
	});

export const searchStores = createServerFn({ method: "GET" })
	.validator(
		z.object({
			country: Country,
			chainId: z.uuid().optional(),
			settlement: z
				.string()
				.regex(/^\d{5}$/)
				.optional(),
			q: z.string().max(80).optional(),
		}),
	)
	.handler(async ({ data }) => {
		await sessionShopper();
		return search(pool.getDb(), data);
	});

export const listSettlements = createServerFn({ method: "GET" })
	.validator(z.object({ country: Country }))
	.handler(async ({ data }) => {
		await sessionShopper();
		return settlements(pool.getDb(), data.country);
	});

export const addMyStore = createServerFn({ method: "POST" })
	.validator(z.object({ storeId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() =>
			add(pool.getDb(), shopper.sub, data.storeId, webJobs),
		);
	});

export const removeMyStore = createServerFn({ method: "POST" })
	.validator(z.object({ storeId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => remove(pool.getDb(), shopper.sub, data.storeId));
	});

export const addStore = createServerFn({ method: "POST" })
	.validator(
		z.object({
			chainId: z.uuid(),
			name: z.string().trim().min(1).max(120),
			address: z.string().trim().min(1).max(200),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => addUkStore(pool.getDb(), shopper.sub, data));
	});

export const setLoyaltyCard = createServerFn({ method: "POST" })
	.validator(z.object({ chainId: z.uuid(), held: z.boolean() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() =>
			setCard(pool.getDb(), shopper.sub, data.chainId, data.held),
		);
	});

export const setSplitSettings = createServerFn({ method: "POST" })
	.validator(
		z.object({
			maxStores: z.number().int().min(1).max(5).optional(),
			country: Country.optional(),
			minSavingMinor: z.number().int().min(0).max(1_000_000).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => setSettings(pool.getDb(), shopper.sub, data));
	});
