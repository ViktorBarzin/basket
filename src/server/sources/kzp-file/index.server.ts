/**
 * `kzp-file`: the Bulgarian government's daily per-Store price file
 * (collect.bg-government-file, research R7). Each run reads /opendata,
 * downloads every linked ZIP that `kzp_file` lacks, oldest first, and keeps
 * each one unchanged in the Bucket with its `kzp_file` row before anything
 * parses it (collect.archive-government-file). Then it loads the ZIP of
 * `forDate`: every Chain (by the ЕИК in the file name), Store and Product,
 * with Shelf and Promo prices. The run engine writes Prices only for Stores
 * in a watched settlement. A Promo price may include a card discount, by
 * the КЗП rules, so it carries `may_include_card`. Each row's category gives
 * its seeded Product type as a fixed hint (type.seeded-from-government-list).
 */
import { z } from "zod";

import { ParseError, SourceFailed } from "../../collect/errors.server";
import type {
	CollectContext,
	HttpRequest,
	Observation,
	SourceAdapter,
} from "../types.server";
import { dbLedger, KZP_SLUG, type KzpLedger } from "./ledger.server";
import {
	archiveKey,
	type KzpFileChain,
	type KzpRow,
	kzpSizeText,
	linkedDates,
	OPENDATA_URL,
	readZip,
	SOFIA,
	zipUrl,
} from "./parse.server";

/** The day's ZIP is neither linked on /opendata nor in the archive. */
export class FileMissing extends SourceFailed {
	constructor(readonly fileDate: string) {
		super("file_missing", fileDate);
		this.name = "FileMissing";
	}
}

const settings = z.object({});
type Settings = z.infer<typeof settings>;

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function isZip(body: Uint8Array): boolean {
	return ZIP_MAGIC.every((b, i) => body[i] === b);
}

/** The Observations of one CSV row: its Shelf price and, when set, its Promo price. */
export function observationsOf(
	row: KzpRow,
	chain: KzpFileChain,
	typeIds: ReadonlyMap<number, string>,
): Observation[] {
	const typeId = typeIds.get(row.category);
	const sizeText = kzpSizeText(row.name);
	const base = {
		product: {
			code: row.code,
			name: row.name,
			...(sizeText ? { sizeText } : {}),
			raw: { code: row.code, name: row.name, category: row.category },
		},
		storeKey: row.storeKey,
		store: {
			name: row.storeKey,
			settlementCode: row.settlementCode,
			city: row.settlementCode === SOFIA ? "София" : "",
		},
		chainKey: chain.eik,
		chainName: chain.name,
		...(typeId ? { typeHint: { productTypeId: typeId, fixed: true } } : {}),
	};
	const out: Observation[] = [
		{ ...base, kind: "shelf", amountMinor: row.shelfMinor },
	];
	if (row.promoMinor !== null)
		out.push({
			...base,
			kind: "promo",
			amountMinor: row.promoMinor,
			mayIncludeCard: true,
		});
	return out;
}

export interface KzpFileDeps {
	/** The `kzp_file` ledger for one run. */
	ledger: (ctx: CollectContext<Settings>) => KzpLedger;
}

export function createKzpFileAdapter(
	deps: KzpFileDeps,
): SourceAdapter<Settings> {
	async function fetchAndArchive(
		ctx: CollectContext<Settings>,
		ledger: KzpLedger,
		date: string,
	): Promise<Uint8Array | null> {
		const res = await ctx.http.request({ url: zipUrl(date) });
		if (res.status !== 200 || !isZip(res.body)) {
			ctx.skip(`zip ${date}: http ${res.status}`);
			return null;
		}
		const archived = await ctx.archive.put(
			archiveKey(date),
			res.body,
			"application/zip",
		);
		await ledger.recordArchived({
			fileDate: date,
			archiveKey: archived.key,
			bytes: archived.bytes,
			sha256: archived.sha256,
		});
		return res.body;
	}

	return {
		slug: KZP_SLUG,
		settings,
		transport: "direct",
		coverage: "snapshot",
		lagDays: 1,
		fixtureDate: "2026-12-20",
		async *collect(ctx) {
			const ledger = deps.ledger(ctx);
			const page = await ctx.http.request({ url: OPENDATA_URL });
			let linked: string[] = [];
			if (page.status === 200)
				linked = linkedDates(new TextDecoder().decode(page.body));
			else ctx.skip(`opendata: http ${page.status}`);

			const held = await ledger.archivedDates();
			for (const date of linked)
				if (date !== ctx.forDate && !held.has(date))
					await fetchAndArchive(ctx, ledger, date);

			let zip: Uint8Array | null = null;
			if (held.has(ctx.forDate))
				zip = await ctx.archive.get(archiveKey(ctx.forDate));
			else if (linked.includes(ctx.forDate))
				zip = await fetchAndArchive(ctx, ledger, ctx.forDate);
			if (zip === null) throw new FileMissing(ctx.forDate);

			const typeIds = await ledger.typeIdsByCategory();
			try {
				for await (const file of readZip(zip)) {
					if (typeof file === "string") {
						ctx.skip(file);
						continue;
					}
					for await (const row of file.rows) {
						if (typeof row === "string") ctx.skip(row);
						else yield* observationsOf(row, file.chain, typeIds);
					}
				}
			} catch (err) {
				if (err instanceof Error && !(err instanceof ParseError))
					throw new ParseError(`zip ${ctx.forDate}: ${err.message}`);
				throw err;
			}
			await ledger.markLoaded(ctx.forDate, ctx.runId);
		},
		fixtureKey(req: HttpRequest) {
			const path = new URL(req.url).pathname;
			if (path === "/opendata") return "opendata.html";
			if (path === "/opendata_files/2026-12-20.zip")
				return "2026-12-20-sample.zip";
			return null;
		},
	};
}

export const kzpFile = createKzpFileAdapter({
	ledger: (ctx) => dbLedger(ctx.db),
});
