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
import { type UnknownKey, unknownViewKeys } from "../explore/catalog.server";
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

export function requireOwnData(shopper: Shopper): void {
	if (!shopper.ownData) throw notLinked();
}

/** A strict View parse: 400 invalid_view with the zod issues. */
export function parseView(input: unknown): View {
	const parsed = ViewSchema.safeParse(input);
	if (!parsed.success) throw invalidView(parsed.error);
	return parsed.data;
}

const WHERE_KEYS: Record<UnknownKey["key"], string> = {
	chains: "GET /api/v1/catalog lists Chain keys",
	stores: "the agent.stores SQL view lists Store ids",
	categories: "GET /api/v1/catalog lists Category slugs",
	types: "GET /api/v1/search finds Product type slugs",
	sources: "GET /api/v1/catalog lists Source slugs",
};

/**
 * The strict parse plus a check that every Chain, Store, Category, Product
 * type and Source in the filters exists: 400 invalid_view naming the unknown
 * ones and GET /api/v1/catalog, so a typo never reads as "no Prices".
 */
export async function parseKnownView(db: Db, input: unknown): Promise<View> {
	return requireKnownKeys(db, parseView(input));
}

export async function requireKnownKeys(db: Db, view: View): Promise<View> {
	const unknown = await unknownViewKeys(db, view);
	if (unknown.length === 0) return view;
	const details = unknown.map((u) => ({
		path: u.key,
		message: `unknown ${u.value}; ${WHERE_KEYS[u.key]}`,
	}));
	throw new ViewError(
		400,
		"invalid_view",
		`unknown keys: ${unknown.map((u) => `${u.key} ${u.value}`).join(", ")}. GET /api/v1/catalog (MCP get_catalog) lists the valid keys.`,
		{ details },
	);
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
