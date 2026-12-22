/**
 * Reading the КЗП daily price file (research R7): the /opendata page's ZIP
 * links, and the ZIP itself, one CSV per Chain named `<name>_<ЕИК>.csv`
 * with the 7 fixed columns of the КЗП rules. The ZIP is unpacked one CSV at
 * a time, and each CSV is streamed through csv-parse, so a whole day (180 MB
 * of CSV) is never in memory at once.
 */
import { Readable } from "node:stream";
import { parse } from "csv-parse";
import { unzipSync } from "fflate";

import { parseSize, type Size } from "#/lib/units";

/** Sofia (EKATTE 68134). */
export const SOFIA = "68134";

const ZIP_LINK = /\/opendata_files\/(\d{4}-\d{2}-\d{2})\.zip/g;

/** The file dates the /opendata page links, oldest first. */
export function linkedDates(html: string): string[] {
	const dates = new Set<string>();
	for (const m of html.matchAll(ZIP_LINK)) if (m[1]) dates.add(m[1]);
	return [...dates].sort();
}

export const zipUrl = (date: string) =>
	`https://kolkostruva.bg/opendata_files/${date}.zip`;

export const OPENDATA_URL = "https://kolkostruva.bg/opendata";

/** The bucket key of one day's ZIP (data-model.md `kzp_file.archive_key`). */
export const archiveKey = (date: string) => `kzp/${date}.zip`;

export interface KzpFileChain {
	/** The ЕИК in the file name. */
	eik: string;
	/** The file name before `_<ЕИК>`, such as "Кауфланд България". */
	name: string;
}

const FILE_NAME = /^(?:.*\/)?(.+)_(\d{9,13})\.csv$/i;

/** The Chain a CSV belongs to, from its file name; null for any other file. */
export function chainOfFile(fileName: string): KzpFileChain | null {
	const m = FILE_NAME.exec(fileName);
	if (!m?.[1] || !m[2]) return null;
	return { name: m[1].trim(), eik: m[2] };
}

/** One row of a Chain's CSV, read and checked. */
export interface KzpRow {
	settlementCode: string;
	/** The full `Търговски обект` string: the Store's identity. */
	storeKey: string;
	name: string;
	code: string;
	category: number;
	shelfMinor: number;
	/** Null when the promo column is empty or 0. */
	promoMinor: number | null;
}

/** "1.73", "1,73", "1.", "6.030000" in euros to cents; null for anything else. */
export function amountMinor(text: string): number | null {
	const t = text.trim().replace(",", ".");
	if (!/^\d+(?:\.\d*)?$/.test(t)) return null;
	const minor = Math.round(Number(t) * 100);
	return Number.isFinite(minor) ? minor : null;
}

/** A CSV record as a KzpRow, or the reason it cannot be read. */
export function readRow(record: readonly string[]): KzpRow | string {
	if (record.length < 7) return `${record.length} columns`;
	const [place, storeName, name, code, category, shelf, promo] = record.map(
		(v) => v ?? "",
	);
	// T Market drops the leading zero of EKATTE codes such as 03928.
	const settlementCode = (place ?? "").trim().padStart(5, "0");
	if (!/^\d{5}$/.test(settlementCode)) return `bad settlement "${place}"`;
	const storeKey = storeName ?? "";
	if (!storeKey.trim()) return "no store";
	const cat = Number((category ?? "").trim());
	if (!Number.isInteger(cat) || cat < 1 || cat > 101)
		return `bad category "${category}"`;
	const shelfMinor = amountMinor(shelf ?? "");
	if (shelfMinor === null || shelfMinor <= 0) return `bad price "${shelf}"`;
	const promoText = (promo ?? "").trim();
	let promoMinor: number | null = null;
	if (promoText !== "") {
		const p = amountMinor(promoText);
		if (p === null) return `bad promo price "${promo}"`;
		if (p > 0 && p < shelfMinor) promoMinor = p;
	}
	return {
		settlementCode,
		storeKey,
		name: (name ?? "").trim(),
		code: (code ?? "").trim(),
		category: cat,
		shelfMinor,
		promoMinor,
	};
}

/**
 * The name sells the item loose, by the kg: a bare "кг" with no number
 * before it ("Домати кг", "нас.кг", "ИЗВАРА КГ/"), or a kg figure after
 * "/", which names the sack or tin the shop weighs from ("СИРЕНЕ / 8КГ/",
 * "/2Х2,5КГ"). The file's price is then per kg.
 */
const LOOSE_KG =
	/(?<![\p{L}\d])(?<!\d[.,]?\s*)(?:кг|kg)(?!\p{L})|\/\s*~?\s*(?:\d+\s*[xх×]\s*)?\d+(?:[.,]\d+)?\s*(?:кг|kg)(?!\p{L})/iu;

const ONE_KG: Size = { quantity: 1000, unit: "g", packCount: 1 };

/** A КЗП row's size: 1 kg for an item sold by the kg, else the size its name gives. */
export function kzpSize(name: string): Size | null {
	return LOOSE_KG.test(name) ? ONE_KG : parseSize(name);
}

/** The size text an Observation carries for a loose item, so the run engine reads 1 kg. */
export function kzpSizeText(name: string): string | undefined {
	return LOOSE_KG.test(name) ? "1 кг" : undefined;
}

/** The CSV names in a ZIP, without unpacking any of them. */
export function csvNames(zip: Uint8Array): string[] {
	const names: string[] = [];
	unzipSync(zip, {
		filter(file) {
			if (file.name.toLowerCase().endsWith(".csv")) names.push(file.name);
			return false;
		},
	});
	return names;
}

const SLICE = 64 * 1024;

function* slices(body: Uint8Array): Generator<Uint8Array> {
	for (let i = 0; i < body.byteLength; i += SLICE)
		yield body.subarray(i, i + SLICE);
}

export interface KzpFileRows {
	chain: KzpFileChain;
	/** Each record as a KzpRow, or the reason it was skipped. */
	rows: AsyncIterable<KzpRow | string>;
}

/**
 * Every Chain's CSV in the ZIP, one at a time. Throws when the bytes are not
 * a ZIP. A CSV whose name carries no ЕИК is reported as one skip.
 */
export async function* readZip(
	zip: Uint8Array,
): AsyncGenerator<KzpFileRows | string> {
	for (const name of csvNames(zip)) {
		const chain = chainOfFile(name);
		if (!chain) {
			yield `file without ЕИК "${name}"`;
			continue;
		}
		const body = unzipSync(zip, { filter: (f) => f.name === name })[name];
		if (!body) continue;
		yield { chain, rows: readCsv(body) };
	}
}

async function* readCsv(body: Uint8Array): AsyncGenerator<KzpRow | string> {
	const broken: string[] = [];
	const parser = Readable.from(slices(body)).pipe(
		parse({
			bom: true,
			from_line: 2,
			relax_quotes: true,
			relax_column_count: true,
			skip_empty_lines: true,
			trim: true,
			skip_records_with_error: true,
			on_skip: (err) => {
				broken.push(`unreadable CSV line: ${err?.message ?? "unknown"}`);
				return undefined;
			},
		}),
	);
	for await (const record of parser as AsyncIterable<string[]>) {
		yield readRow(record);
		while (broken.length > 0) yield broken.shift() ?? "";
	}
	yield* broken;
}
