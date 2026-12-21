/**
 * The derived status of a Source (data-model.md "Derived status", research
 * R11). Never stored: worked out from the Source row and its latest Runs.
 */
import { asc, eq, sql } from "drizzle-orm";

import { daysBetween, todayIn } from "#/lib/dates";
import {
	chain,
	country,
	type RunOutcome,
	type SourceKind,
	type SourceTransport,
	source,
} from "../db/schema.server";
import type { Db, Tx } from "../db.server";

export type SourceStatus =
	| "ok"
	| "stale"
	| "blocked"
	| "failing"
	| "stopped"
	| "no_route";

export interface StatusInput {
	enabled: boolean;
	retiredOn: string | null;
	transport: SourceTransport;
	kind: SourceKind;
	freshnessDays: number;
}

/**
 * `stopped` if retired or disabled; `no_route` with no transport (receipt
 * Sources aside); receipt Sources are always `ok`; then from the latest
 * finished Run: `blocked`, `failing` (`failed` or `empty`), `stale` when the
 * latest `ok` Run is older than `freshness_days`, else `ok`.
 */
export function deriveStatus(
	src: StatusInput,
	latest: { outcome: RunOutcome } | null,
	lastOk: { forDate: string } | null,
	today: string,
): SourceStatus {
	if (!src.enabled || (src.retiredOn !== null && src.retiredOn <= today))
		return "stopped";
	if (src.kind === "receipt") return "ok";
	if (src.transport === "none") return "no_route";
	if (latest?.outcome === "blocked") return "blocked";
	if (latest?.outcome === "failed" || latest?.outcome === "empty")
		return "failing";
	if (lastOk === null || daysBetween(lastOk.forDate, today) > src.freshnessDays)
		return "stale";
	return "ok";
}

/** A Source counts as active (collected and alerted on) when it is enabled, not retired, has a route and is not a receipt Source. */
export function isActive(src: StatusInput, today: string): boolean {
	const status = deriveStatus(src, null, { forDate: today }, today);
	return (
		status !== "stopped" && status !== "no_route" && src.kind !== "receipt"
	);
}

export interface SourceStatusRow {
	slug: string;
	chain: string | null;
	country: string;
	kind: SourceKind;
	status: SourceStatus;
	active: boolean;
	freshnessDays: number;
	/** End of the latest `ok` Run. */
	lastGoodRunAt: Date | null;
	lastGoodRunDate: string | null;
	/** The latest finished Run. */
	lastOutcome: RunOutcome | null;
	lastRunAt: Date | null;
	stopReason: string | null;
	stopStatus: number | null;
	lastRequests: Record<string, number> | null;
}

interface Latest {
	outcome: RunOutcome;
	finished_at: string | Date | null;
	stop_reason: string | null;
	stop_status: number | null;
	requests_by_status: Record<string, number> | null;
}

function asDate(value: string | Date | null | undefined): Date | null {
	if (value === null || value === undefined) return null;
	return value instanceof Date ? value : new Date(value);
}

/** Every Source with its status, ordered by Country and slug. */
export async function listSourceStatuses(
	db: Db | Tx,
	opts: { country?: string; now?: Date } = {},
): Promise<SourceStatusRow[]> {
	const rows = await db
		.select({
			source,
			chainName: chain.name,
			timeZone: country.timeZone,
			latest: sql<Latest | null>`(
				select row_to_json(r) from (
					select outcome, finished_at, stop_reason, stop_status, requests_by_status
					from run where run.source_id = ${source.id} and outcome <> 'running'
					order by finished_at desc nulls last limit 1
				) r)`,
			lastOk: sql<{ for_date: string; finished_at: string } | null>`(
				select row_to_json(r) from (
					select for_date, finished_at from run
					where run.source_id = ${source.id} and outcome = 'ok'
					order by for_date desc, finished_at desc limit 1
				) r)`,
		})
		.from(source)
		.innerJoin(country, eq(country.code, source.countryCode))
		.leftJoin(chain, eq(chain.id, source.chainId))
		.where(opts.country ? eq(source.countryCode, opts.country) : undefined)
		.orderBy(asc(source.countryCode), asc(source.slug));
	return rows.map((r) => {
		const today = todayIn(r.timeZone, opts.now);
		const latest = r.latest;
		const lastOk = r.lastOk ? { forDate: r.lastOk.for_date } : null;
		return {
			slug: r.source.slug,
			chain: r.chainName,
			country: r.source.countryCode,
			kind: r.source.kind,
			status: deriveStatus(r.source, latest, lastOk, today),
			active: isActive(r.source, today),
			freshnessDays: r.source.freshnessDays,
			lastGoodRunAt: asDate(r.lastOk?.finished_at),
			lastGoodRunDate: r.lastOk?.for_date ?? null,
			lastOutcome: latest?.outcome ?? null,
			lastRunAt: asDate(latest?.finished_at),
			stopReason: latest?.stop_reason ?? null,
			stopStatus: latest?.stop_status ?? null,
			lastRequests: latest?.requests_by_status ?? null,
		};
	});
}
