/**
 * Source gauges (contracts/metrics-and-alerts.md, research R11), read from
 * Postgres when Prometheus scrapes, so they hold across restarts and every
 * web pod exports the same values. The `Basket` alert rules in the infra
 * repo read them.
 */
import { getLogger } from "@viktorbarzin/log";
import { sql } from "drizzle-orm";
import { Gauge, type Registry } from "prom-client";
import {
	listSourceStatuses,
	type SourceStatusRow,
} from "../collect/status.server";
import { runOutcome } from "../db/schema.server";
import type { Db } from "../db.server";

const log = getLogger("basket.metrics");
const OUTCOMES = runOutcome.enumValues.filter((o) => o !== "running");

interface Snapshot {
	sources: SourceStatusRow[];
	kzpLastDate: string | null;
}

/** Registers the gauges on `registry`; each scrape runs two queries. */
export function registerSourceGauges(registry: Registry, db: () => Db): void {
	// A second start of the plugin in one process (dev reloads) keeps the first set.
	if (registry.getSingleMetric("basket_source_active")) return;
	let pending: { at: number; value: Promise<Snapshot | null> } | null = null;
	const snapshot = (): Promise<Snapshot | null> => {
		// One read serves every gauge of the same scrape.
		if (pending && Date.now() - pending.at < 1_000) return pending.value;
		const value = (async () => {
			try {
				const sources = await listSourceStatuses(db());
				const [row] = (await db().execute(
					sql`select max(file_date)::text as d from kzp_file`,
				)) as unknown as { d: string | null }[];
				return { sources, kzpLastDate: row?.d ?? null };
			} catch (err) {
				log.warning("source gauges not read", {
					error: err instanceof Error ? err.message : String(err),
				});
				return null;
			}
		})();
		pending = { at: Date.now(), value };
		return value;
	};

	new Gauge({
		name: "basket_source_active",
		help: "1 when the Source is enabled, not retired and has a route.",
		labelNames: ["source", "country"],
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			for (const s of snap?.sources ?? [])
				if (s.kind !== "receipt")
					this.set({ source: s.slug, country: s.country }, s.active ? 1 : 0);
		},
	});
	new Gauge({
		name: "basket_source_last_good_run_timestamp_seconds",
		help: "End of the Source's latest ok Run.",
		labelNames: ["source"],
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			for (const s of snap?.sources ?? [])
				if (s.lastGoodRunAt)
					this.set(
						{ source: s.slug },
						Math.floor(s.lastGoodRunAt.getTime() / 1000),
					);
		},
	});
	new Gauge({
		name: "basket_source_freshness_seconds",
		help: "The Source's freshness limit: freshness_days * 86400.",
		labelNames: ["source"],
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			for (const s of snap?.sources ?? [])
				if (s.kind !== "receipt")
					this.set({ source: s.slug }, s.freshnessDays * 86_400);
		},
	});
	new Gauge({
		name: "basket_source_last_run_outcome",
		help: "1 for the outcome of the Source's latest finished Run, 0 for the others.",
		labelNames: ["source", "outcome"],
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			for (const s of snap?.sources ?? []) {
				if (s.lastOutcome === null) continue;
				for (const outcome of OUTCOMES)
					this.set(
						{ source: s.slug, outcome },
						s.lastOutcome === outcome ? 1 : 0,
					);
			}
		},
	});
	new Gauge({
		name: "basket_source_last_run_requests",
		help: "Requests of the Source's latest finished Run, by status.",
		labelNames: ["source", "status"],
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			for (const s of snap?.sources ?? [])
				for (const [status, count] of Object.entries(s.lastRequests ?? {}))
					this.set({ source: s.slug, status }, count);
		},
	});
	new Gauge({
		name: "basket_kzp_file_last_date_timestamp_seconds",
		help: "Date of the newest archived gov ZIP.",
		registers: [registry],
		async collect() {
			this.reset();
			const snap = await snapshot();
			if (snap?.kzpLastDate)
				this.set(
					Math.floor(Date.parse(`${snap.kzpLastDate}T00:00:00Z`) / 1000),
				);
		},
	});
}
