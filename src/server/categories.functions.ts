/**
 * Category server functions (category.every-type-has-one). Categories are
 * shared: a move is seen by every Shopper and audited with who made it.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { Slug } from "#/lib/view";
import { sessionShopper, withStatus } from "./agent/session.server";
import {
	listCategories as listIn,
	moveTypeCategory as moveIn,
} from "./categories.server";
import { pool } from "./db.server";

/** Each Category with its Product types, in grid order. */
export const listCategories = createServerFn({ method: "GET" }).handler(
	async () => {
		await sessionShopper();
		return listIn(pool.getDb());
	},
);

/** Moves a Product type to another Category. */
export const moveTypeCategory = createServerFn({ method: "POST" })
	.validator(z.object({ typeId: z.uuid(), category: Slug }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return withStatus(() =>
			moveIn(pool.getDb(), { ...data, shopperSub: shopper.sub }),
		);
	});
