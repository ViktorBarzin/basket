/**
 * Agent links for the signed-in Shopper (agent.token-required): a one-time
 * code an agent sends to POST /api/v1/agent-link, the agents linked so far,
 * and unlinking one. Links are the Shopper's own: writes publish to their
 * `sub`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { sessionShopper } from "./agent/session.server";
import { createLinkCode, listLinks, unlink } from "./agent/shopper.server";
import { pool } from "./db.server";

/** A new 8-character code, valid 10 minutes, usable once. */
export const createAgentLinkCode = createServerFn({ method: "POST" }).handler(
	async () => {
		const shopper = await sessionShopper();
		const { code, expiresAt } = await createLinkCode(pool.getDb(), shopper.sub);
		return { code, expiresAt: expiresAt.toISOString() };
	},
);

export const listAgentLinks = createServerFn({ method: "GET" }).handler(
	async () => {
		const shopper = await sessionShopper();
		return listLinks(pool.getDb(), shopper.sub);
	},
);

/** Removes one of the Shopper's own links; returns the links left. */
export const unlinkAgent = createServerFn({ method: "POST" })
	.validator(z.object({ agentSub: z.string().min(1).max(200) }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		return unlink(pool.getDb(), shopper.sub, data.agentSub);
	});
