/**
 * Whose data a caller sees (agent.token-required; data-model.md "Shopper
 * resolution", research R9). A session user is their own Shopper. An agent's
 * token acts for the Shopper it was linked to with a one-time code; an
 * unlinked token sees shared data only.
 */
import { createHash, randomInt } from "node:crypto";
import type { AuthUser } from "@viktorbarzin/auth";
import { ApiError } from "@viktorbarzin/runtime";
import { and, asc, eq, gt, isNull, lt, or } from "drizzle-orm";

import { agentKeys } from "#/lib/query-keys";
import { agentLink, agentLinkCode } from "../db/schema.server";
import type { Db, Tx } from "../db.server";
import { ViewError } from "../explore/errors.server";
import { realtime } from "../realtime.server";

export interface Shopper {
	/** Whose per-Shopper data this caller reads. */
	sub: string;
	/** The caller's own username. */
	username: string;
	via: AuthUser["via"];
	/** A token linked to a Shopper. */
	linked: boolean;
	/** The caller may read per-Shopper data: a session user, or a linked token. */
	ownData: boolean;
}

/** The caller's own key: the OIDC `sub`, or the dev user's name. */
export function ownSub(user: Pick<AuthUser, "sub" | "username">): string {
	return user.sub ?? `dev:${user.username}`;
}

const HOUR_MS = 3_600_000;

export async function resolveShopper(
	db: Db | Tx,
	user: AuthUser,
): Promise<Shopper> {
	const self = ownSub(user);
	if (user.via !== "token")
		return {
			sub: self,
			username: user.username,
			via: user.via,
			linked: false,
			ownData: true,
		};
	const [link] = await db
		.select()
		.from(agentLink)
		.where(eq(agentLink.agentSub, self));
	if (!link)
		return {
			sub: self,
			username: user.username,
			via: user.via,
			linked: false,
			ownData: false,
		};
	await touchLastUsed(db, self);
	return {
		sub: link.ownerSub,
		username: user.username,
		via: user.via,
		linked: true,
		ownData: true,
	};
}

/**
 * The caller's own key for a session-only /api route, such as a Receipt
 * upload: an agent's token gets 403, like a server function (research R9).
 */
export function sessionSub(user: AuthUser): string {
	if (user.via === "token") throw sessionRequired();
	return ownSub(user);
}

function sessionRequired(): ApiError {
	return new ApiError(
		403,
		"session_required",
		"This call needs a signed-in Shopper. Agents use /api/v1 or /api/mcp.",
	);
}

/**
 * The Shopper behind a server function call. Server functions are the
 * app's own UI and read and write the Shopper's data, so they take a
 * session only: an agent's token, linked or not, gets 403. Agents use the
 * read-only /api/v1 and /api/mcp routes (research R9).
 */
export async function resolveSessionShopper(
	db: Db | Tx,
	user: AuthUser,
): Promise<Shopper> {
	if (user.via === "token") throw sessionRequired();
	return resolveShopper(db, user);
}

/** `last_used_at` moves at most once an hour, so reads do not write every time. */
export async function touchLastUsed(
	db: Db | Tx,
	agentSub: string,
	now: Date = new Date(),
): Promise<void> {
	await db
		.update(agentLink)
		.set({ lastUsedAt: now })
		.where(
			and(
				eq(agentLink.agentSub, agentSub),
				or(
					isNull(agentLink.lastUsedAt),
					lt(agentLink.lastUsedAt, new Date(now.getTime() - HOUR_MS)),
				),
			),
		);
}

/** Crockford base32 without 0, O, 1 and I, so a code reads back without doubt. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 8;
const CODE_TTL_MS = 10 * 60_000;
const MAX_OPEN_CODES = 3;

export function hashCode(code: string): string {
	return createHash("sha256").update(normaliseCode(code)).digest("hex");
}

function normaliseCode(code: string): string {
	return code.toUpperCase().replace(/[\s-]/g, "");
}

/** A new one-time code for the Shopper; a fourth unused code replaces the oldest. */
export async function createLinkCode(
	db: Db,
	ownerSub: string,
	now: Date = new Date(),
): Promise<{ code: string; expiresAt: Date }> {
	const code = Array.from(
		{ length: CODE_LENGTH },
		() => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
	).join("");
	const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
	await db.transaction(async (tx) => {
		const open = await tx
			.select({ codeHash: agentLinkCode.codeHash })
			.from(agentLinkCode)
			.where(
				and(
					eq(agentLinkCode.ownerSub, ownerSub),
					isNull(agentLinkCode.usedAt),
					gt(agentLinkCode.expiresAt, now),
				),
			)
			.orderBy(asc(agentLinkCode.createdAt));
		for (const old of open.slice(
			0,
			Math.max(0, open.length - MAX_OPEN_CODES + 1),
		))
			await tx
				.delete(agentLinkCode)
				.where(eq(agentLinkCode.codeHash, old.codeHash));
		await tx.insert(agentLinkCode).values({
			codeHash: hashCode(code),
			ownerSub,
			expiresAt,
			createdAt: now,
		});
	});
	return { code, expiresAt };
}

/**
 * The agent sends the code once (POST /api/v1/agent-link). A used or expired
 * code answers `link_code_invalid`. A new link for the same agent replaces
 * the old one.
 */
export async function redeemLinkCode(
	db: Db,
	agent: { sub: string; username: string },
	code: string,
	now: Date = new Date(),
): Promise<{ ownerSub: string }> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.update(agentLinkCode)
			.set({ usedAt: now, usedBySub: agent.sub })
			.where(
				and(
					eq(agentLinkCode.codeHash, hashCode(code)),
					isNull(agentLinkCode.usedAt),
					gt(agentLinkCode.expiresAt, now),
				),
			)
			.returning({ ownerSub: agentLinkCode.ownerSub });
		if (!row)
			throw new ViewError(
				400,
				"link_code_invalid",
				"The link code is wrong, used or expired. Ask the Shopper for a new one on /agents.",
			);
		await tx
			.insert(agentLink)
			.values({
				agentSub: agent.sub,
				ownerSub: row.ownerSub,
				agentUsername: agent.username,
				createdAt: now,
			})
			.onConflictDoUpdate({
				target: agentLink.agentSub,
				set: {
					ownerSub: row.ownerSub,
					agentUsername: agent.username,
					createdAt: now,
					lastUsedAt: null,
				},
			});
		await realtime.publishInTx(tx, row.ownerSub, {
			type: "invalidate",
			keys: [agentKeys.all],
			source: null,
		});
		return { ownerSub: row.ownerSub };
	});
}

export interface AgentLinkView {
	agentSub: string;
	agentUsername: string;
	createdAt: string;
	lastUsedAt: string | null;
}

export async function listLinks(
	db: Db | Tx,
	ownerSub: string,
): Promise<AgentLinkView[]> {
	const rows = await db
		.select()
		.from(agentLink)
		.where(eq(agentLink.ownerSub, ownerSub))
		.orderBy(asc(agentLink.createdAt));
	return rows.map((r) => ({
		agentSub: r.agentSub,
		agentUsername: r.agentUsername,
		createdAt: r.createdAt.toISOString(),
		lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
	}));
}

/** Deletes the link only when it is the owner's; returns the owner's links. */
export async function unlink(
	db: Db,
	ownerSub: string,
	agentSub: string,
): Promise<AgentLinkView[]> {
	await db.transaction(async (tx) => {
		await tx
			.delete(agentLink)
			.where(
				and(eq(agentLink.agentSub, agentSub), eq(agentLink.ownerSub, ownerSub)),
			);
		await realtime.publishInTx(tx, ownerSub, {
			type: "invalidate",
			keys: [agentKeys.all],
			source: null,
		});
	});
	return listLinks(db, ownerSub);
}
