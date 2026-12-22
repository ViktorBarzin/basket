/**
 * The Due list for the signed-in Shopper (contracts/ui.md): read, move the
 * Trip date, add or remove a type by hand. Writes publish `dueKeys` to the
 * owner's topic.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sessionShopper, withStatus } from "./agent/session.server";
import { pool } from "./db.server";
import {
	editDue as edit,
	getDueList as list,
	setTripDate as setDate,
} from "./due/list.server";

const Country = z.enum(["GB", "BG"]);

export const getDueList = createServerFn({ method: "GET" })
	.validator(z.object({ country: Country.optional() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return list(pool.getDb(), shopper.sub, { country: data.country });
	});

export const setTripDate = createServerFn({ method: "POST" })
	.validator(z.object({ tripId: z.uuid(), date: z.iso.date() }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(async () => {
			const country = await setDate(
				pool.getDb(),
				shopper.sub,
				data.tripId,
				data.date,
			);
			return list(pool.getDb(), shopper.sub, { country });
		});
	});

export const editDue = createServerFn({ method: "POST" })
	.validator(
		z.object({
			tripId: z.uuid(),
			productTypeId: z.uuid(),
			action: z.enum(["add", "remove"]),
			quantity: z.number().int().min(1).max(99).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(async () => {
			const country = await edit(pool.getDb(), shopper.sub, data);
			return list(pool.getDb(), shopper.sub, { country });
		});
	});
