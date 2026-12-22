/**
 * The signed-in Shopper behind a server function call; an agent's token
 * gets 403 (resolveSessionShopper). Start sends an error
 * a function throws with status 200 in its RPC envelope; setting the status
 * keeps the HTTP answer honest for proxies, logs and metrics.
 */
import { getRequest, setResponseStatus } from "@tanstack/react-start/server";
import { ApiError } from "@viktorbarzin/runtime";

import { requireMember } from "../auth.server";
import { pool } from "../db.server";
import { resolveSessionShopper, type Shopper } from "./shopper.server";

export async function sessionShopper(): Promise<Shopper> {
	try {
		const user = await requireMember(getRequest());
		return await resolveSessionShopper(pool.getDb(), user);
	} catch (err) {
		if (err instanceof ApiError) setResponseStatus(err.status);
		throw err;
	}
}

/** Runs `fn`, keeping the HTTP status of an ApiError it throws. */
export async function withStatus<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof ApiError) setResponseStatus(err.status);
		throw err;
	}
}
