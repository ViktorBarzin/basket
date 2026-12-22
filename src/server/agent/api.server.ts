/**
 * The plumbing every `/api/v1` and `/api/mcp` handler shares: identity
 * through `appAuth.handleApi` (bearer JWT, else the session cookie), the
 * Shopper the caller acts for, and the View error envelope.
 */

import { defaultParseSearch } from "@tanstack/react-router";
import type { AuthUser } from "@viktorbarzin/auth";

import { type View, ViewSchema } from "#/lib/view";
import { appAuth } from "../auth.server";
import type { Db } from "../db.server";
import { pool } from "../db.server";
import {
	invalidView,
	ViewError,
	viewErrorResponse,
} from "../explore/errors.server";
import { resolveShopper, type Shopper } from "./shopper.server";

export interface ApiContext {
	user: AuthUser;
	shopper: Shopper;
	db: Db;
}

export function agentApi(
	request: Request,
	fn: (ctx: ApiContext) => Promise<Response>,
): Promise<Response> {
	return appAuth.handleApi(request, async (user) => {
		try {
			const db = pool.getDb();
			const shopper = await resolveShopper(db, user);
			return await fn({ user, shopper, db });
		} catch (err) {
			if (err instanceof ViewError) return viewErrorResponse(err);
			throw err;
		}
	});
}

/** What an unlinked agent does to read a Shopper's own data. */
export const LINK_STEPS = [
	"A Shopper signs in to Basket, opens /agents and makes a link code.",
	'The agent sends POST /api/v1/agent-link with {"code": "<the code>"} once, with its token.',
	"Per-Shopper routes and tools then answer for that Shopper.",
];

export function notLinked(): ViewError {
	return new ViewError(
		409,
		"agent_not_linked",
		"This token is not linked to a Shopper, so it sees shared Prices only.",
		{ extra: { steps: LINK_STEPS } },
	);
}

/** Areas 002 (Due list) and 003 (Split) answer these once they land. */
export function notAvailableYet(what: string): ViewError {
	return new ViewError(
		501,
		"not_available_yet",
		`${what} is not available yet: that part of Basket has not been built.`,
	);
}

export function requireOwnData(shopper: Shopper): void {
	if (!shopper.ownData) throw notLinked();
}

/** A strict View parse: 400 invalid_view with the zod issues. */
export function parseView(input: unknown): View {
	const parsed = ViewSchema.safeParse(input);
	if (!parsed.success) throw invalidView(parsed.error);
	return parsed.data;
}

/**
 * An `/explore` link a Shopper pasted, replayed as its View through
 * Router's own search parser, then the strict schema (research R6).
 */
export function viewFromLink(link: string, request: Request): View {
	let url: URL;
	const here = new URL(request.url);
	try {
		url = new URL(link, here.origin);
	} catch {
		throw new ViewError(400, "invalid_link", "the link is not a URL");
	}
	const sameHost =
		url.host === here.host ||
		url.host === (request.headers.get("host") ?? "") ||
		link.startsWith("/");
	if (url.pathname !== "/explore" || !sameHost)
		throw new ViewError(
			400,
			"invalid_link",
			"the link is not an /explore link of this Basket",
		);
	return parseView(defaultParseSearch(url.search));
}

/** JSON body, or 400 invalid_view. */
export async function readBody(request: Request): Promise<unknown> {
	try {
		return await request.json();
	} catch {
		throw new ViewError(400, "invalid_view", "body: invalid JSON");
	}
}
