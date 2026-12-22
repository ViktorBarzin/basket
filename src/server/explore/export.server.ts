/**
 * CSV export of any View (explore.export; research R7). `prices` streams
 * in keyset batches of 2,000 rows; each batch is one `runView` call, which
 * takes a pool connection and gives it back, so a long download never holds
 * one. `groups`, `pivot` and `index` are small and go in one query. The
 * columns are the row schema's keys, money as decimal currency.
 */
import { csvLine } from "#/lib/csv";
import { csvValues } from "#/lib/explore-rows";
import { normaliseView, type View } from "#/lib/view";
import type { Shopper } from "../agent/shopper.server";
import type { Db } from "../db.server";
import { runView } from "./run-view.server";

export const EXPORT_BATCH = 2000;
/** One query for groups, pivot and index: far more rows than they ever have. */
const ONE_QUERY = 100_000;

export function exportFilename(show: View["show"], day: string): string {
	return `basket-${show}-${day}.csv`;
}

/**
 * The CSV as a stream. The first batch runs before the stream is returned,
 * so a View error answers as JSON instead of a broken file.
 */
export async function exportCsv(
	db: Db,
	shopper: Shopper,
	input: View,
	opts: { batch?: number } = {},
): Promise<ReadableStream<Uint8Array>> {
	const view = normaliseView(input);
	const batch =
		view.show === "prices" ? (opts.batch ?? EXPORT_BATCH) : ONE_QUERY;
	const encoder = new TextEncoder();
	const page = (cursor?: string) =>
		runView(db, shopper, {
			...view,
			pageSize: batch,
			...(cursor ? { cursor } : {}),
		});
	// A batch is fetched only when the reader asks for it, so nothing runs,
	// and no connection is held, while the reader waits.
	let next: Awaited<ReturnType<typeof page>> | null = await page();
	let cursor: string | null = null;
	let header = true;
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				const answer = next ?? (cursor ? await page(cursor) : null);
				next = null;
				if (!answer) {
					controller.close();
					return;
				}
				const lines = header ? [csvLine(answer.columns.map((c) => c.key))] : [];
				header = false;
				for (const row of answer.rows)
					lines.push(csvLine(csvValues(row, answer.columns)));
				controller.enqueue(encoder.encode(lines.join("")));
				cursor = view.show === "prices" ? answer.nextCursor : null;
			},
		},
		{ highWaterMark: 0 },
	);
}
