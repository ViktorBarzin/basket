/**
 * The Split and Pinned brands for the signed-in Shopper (specs/003-split
 * contracts/ui.md). `getSplit` reads the open Trip's Split and writes
 * nothing, so refetches are free. `openSplit`, sent once when the page
 * opens, keeps the Trip's snapshot and tracks `split.opened`. Neither
 * publishes.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sessionShopper, withStatus } from "./agent/session.server";
import { pool } from "./db.server";
import {
	brandsForType as brands,
	setPinnedBrand as pin,
	listPinnedBrands as pins,
} from "./split/pins.server";
import { openSplit as open, splitForTrip } from "./split/split.server";

export const getSplit = createServerFn({ method: "GET" })
	.validator(z.object({ tripId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() =>
			splitForTrip(pool.getDb(), shopper.sub, data.tripId),
		);
	});

export const openSplit = createServerFn({ method: "POST" })
	.validator(z.object({ tripId: z.uuid() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		await withStatus(() => open(pool.getDb(), shopper.sub, data.tripId));
		return { opened: true };
	});

export const listPinnedBrands = createServerFn({ method: "GET" }).handler(
	async () => {
		const shopper = await sessionShopper();
		return pins(pool.getDb(), shopper.sub);
	},
);

export const setPinnedBrand = createServerFn({ method: "POST" })
	.validator(
		z.object({
			productTypeId: z.uuid(),
			brand: z.string().trim().max(80).nullable(),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() => pin(pool.getDb(), shopper.sub, data));
	});

export const brandsForType = createServerFn({ method: "GET" })
	.validator(
		z.object({ productTypeId: z.uuid(), country: z.enum(["GB", "BG"]) }),
	)
	.handler(async ({ data }) => {
		await sessionShopper();
		return brands(pool.getDb(), data);
	});
