/**
 * The ways a Source run stops early. The run engine turns each into the Run's
 * outcome and `stop_reason` (data-model.md `run.outcome`, `run.stop_reason`).
 */

/** A 401, 403 or 429: the run makes no more requests (collect.one-attempt-per-run). */
export class SourceBlocked extends Error {
	constructor(
		readonly status: number,
		readonly url: string,
	) {
		super(`source answered ${status}`);
		this.name = "SourceBlocked";
	}
}

/** `max_requests` reached. */
export class BudgetExhausted extends Error {
	constructor(readonly maxRequests: number) {
		super(`request budget of ${maxRequests} used up`);
		this.name = "BudgetExhausted";
	}
}

/** No answer came: `timeout` or `network`. Never retried. */
export class RequestFailed extends Error {
	constructor(
		readonly reason: "timeout" | "network",
		readonly detail: string,
	) {
		super(`${reason}: ${detail}`);
		this.name = "RequestFailed";
	}
}

/** Egress `london` with no LONDON_PROXY_URL (collect.london-fallback). */
export class EgressUnavailable extends Error {
	constructor() {
		super("egress_unavailable");
		this.name = "EgressUnavailable";
	}
}

/** An impersonate or browser Source with no sidecar or CDP URL. */
export class TransportUnavailable extends Error {
	constructor(readonly transport: string) {
		super(`transport_unavailable: ${transport}`);
		this.name = "TransportUnavailable";
	}
}

/** A response that does not match the adapter's schema at all. */
export class ParseError extends Error {
	constructor(detail: string) {
		super(detail);
		this.name = "ParseError";
	}
}

/** An archiving Source with no Bucket. */
export class ArchiveUnavailable extends Error {
	constructor() {
		super("archive_unavailable");
		this.name = "ArchiveUnavailable";
	}
}

/**
 * An adapter's own reason to fail the run, such as `file_missing` for a gov
 * file that is not published. The Run's `stop_reason` is the message,
 * `<reason>` or `<reason>: <detail>`.
 */
export class SourceFailed extends Error {
	constructor(
		readonly reason: string,
		readonly detail?: string,
	) {
		super(detail === undefined ? reason : `${reason}: ${detail}`);
		this.name = "SourceFailed";
	}
}
