/**
 * `bun run collect`: one run of one Source by hand, or of every registered
 * Source against its fixtures (`--all --fixtures`, which `bun run
 * seed:fixtures` uses to fill a local database for reviewing pages). Prints
 * each finished Run as one JSON line. `--all --fixtures` then types the
 * Products named in the saved `types.assign` answer
 * (src/server/types/fixtures/saved-types.json) and prints how many.
 *
 *   --source <slug>          the Source to run
 *   --all                    every registered adapter (needs --fixtures)
 *   --fixtures               answer from the adapter's fixtures/, no live request
 *                            and no Claude call (fixtures/claude-<model>.json)
 *   --fixture-status <code>  with --fixtures: answer every request with this status
 *   --zip <path>             with --fixtures: answer .zip requests with this file
 *   --date <YYYY-MM-DD>      the day collected (default: today in the Country,
 *                            or with --fixtures the adapter's fixtureDate)
 *
 * A live run sends real requests: run one Source at a time and read its Run
 * before the next (AGENTS.md). Exit code 0 when every Run ended ok or empty,
 * 3 when one ended blocked or failed, 2 on a usage error.
 */
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { isIsoDate } from "#/lib/dates";
import type { Run } from "../db/schema.server";
import type { Db } from "../db.server";
import type { CollectRoutes } from "../env.server";
import { adapters as registered } from "../sources/registry.server";
import type { SourceAdapter } from "../sources/types.server";
import savedFile from "../types/fixtures/saved-types.json";
import {
	applySavedTypes,
	type SavedTypes,
	savedTypes,
} from "../types/saved.server";
import { memoryArchive } from "./archive.server";
import { fixtureClaude } from "./fixture-claude.server";
import { fixturesDir } from "./fixture-transport.server";
import { runSource } from "./run.server";

export interface CliOptions {
	sources: string[] | "all";
	fixtures: boolean;
	fixtureStatus?: number;
	zip?: string;
	date?: string;
}

export class UsageError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "UsageError";
	}
}

export function parseCliArgs(argv: string[]): CliOptions {
	let values: ReturnType<typeof parse>["values"];
	try {
		values = parse(argv).values;
	} catch (err) {
		throw new UsageError(err instanceof Error ? err.message : String(err));
	}
	if (!values.all && !values.source)
		throw new UsageError("give --source <slug> or --all");
	if (values.all && values.source)
		throw new UsageError("give --source or --all, not both");
	if (values.all && !values.fixtures)
		throw new UsageError(
			"--all runs only with --fixtures; live runs go one Source at a time",
		);
	if ((values["fixture-status"] || values.zip) && !values.fixtures)
		throw new UsageError("--fixture-status and --zip need --fixtures");
	const status = values["fixture-status"]
		? Number(values["fixture-status"])
		: undefined;
	if (
		status !== undefined &&
		!(Number.isInteger(status) && status >= 100 && status <= 599)
	)
		throw new UsageError("--fixture-status must be an HTTP status");
	if (values.date && !isIsoDate(values.date))
		throw new UsageError("--date must be YYYY-MM-DD");
	if (values.zip && !existsSync(values.zip))
		throw new UsageError(`--zip: no file at ${values.zip}`);
	return {
		sources: values.all ? "all" : [values.source ?? ""],
		fixtures: values.fixtures ?? false,
		...(status !== undefined ? { fixtureStatus: status } : {}),
		...(values.zip ? { zip: values.zip } : {}),
		...(values.date ? { date: values.date } : {}),
	};
}

function parse(argv: string[]) {
	return parseArgs({
		args: argv,
		strict: true,
		options: {
			source: { type: "string" },
			all: { type: "boolean" },
			fixtures: { type: "boolean" },
			"fixture-status": { type: "string" },
			zip: { type: "string" },
			date: { type: "string" },
		},
	});
}

/** Runs the chosen Sources one after another; returns the finished Runs. */
export async function runCli(
	opts: CliOptions,
	deps: {
		db: Db;
		routes: CollectRoutes;
		adapters?: readonly SourceAdapter[];
		fixturesRoot?: string;
		savedTypes?: SavedTypes;
		print?: (line: string) => void;
	},
): Promise<{ runs: Run[]; exitCode: number }> {
	const all = deps.adapters ?? registered;
	const print = deps.print ?? ((line: string) => console.log(line));
	const chosen =
		opts.sources === "all"
			? all.filter((a) => existsSync(fixturesDir(a.slug, deps.fixturesRoot)))
			: opts.sources.map((slug) => {
					const found = all.find((a) => a.slug === slug);
					if (!found) throw new UsageError(`no adapter for "${slug}"`);
					return found;
				});
	const runs: Run[] = [];
	for (const adapter of chosen) {
		const finished = await runSource({
			db: deps.db,
			adapter,
			...(opts.date
				? { forDate: opts.date }
				: opts.fixtures && adapter.fixtureDate
					? { forDate: adapter.fixtureDate }
					: {}),
			mode: opts.fixtures
				? {
						kind: "fixtures",
						dir: fixturesDir(adapter.slug, deps.fixturesRoot),
						...(opts.fixtureStatus !== undefined
							? { forcedStatus: opts.fixtureStatus }
							: {}),
						...(opts.zip ? { zip: opts.zip } : {}),
					}
				: { kind: "live" },
			routes: deps.routes,
			...(opts.fixtures
				? {
						archive: memoryArchive(),
						claude: fixtureClaude(fixturesDir(adapter.slug, deps.fixturesRoot)),
					}
				: {}),
		});
		runs.push(finished);
		print(JSON.stringify({ source: adapter.slug, ...finished }));
	}
	if (opts.sources === "all" && opts.fixtures) {
		const typed = await applySavedTypes(
			deps.db,
			deps.savedTypes ?? savedTypes.parse(savedFile),
		);
		print(JSON.stringify({ savedTypes: typed }));
	}
	const bad = runs.some(
		(r) => r.outcome === "blocked" || r.outcome === "failed",
	);
	return { runs, exitCode: bad ? 3 : 0 };
}
