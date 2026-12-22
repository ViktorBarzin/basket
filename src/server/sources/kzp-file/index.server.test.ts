/**
 * kzp-file against the trimmed 2026-12-20 sample of the КЗП ZIP and the
 * saved /opendata page, through the fixture transport and an in-memory
 * Bucket, on a real Postgres (TEST_DATABASE_URL).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { Size } from "#/lib/units";
import {
	memoryArchive,
	type RunArchive,
} from "#/server/collect/archive.server";
import { runSource } from "#/server/collect/run.server";
import { deriveStatus, isActive } from "#/server/collect/status.server";
import {
	chain,
	kzpFile,
	price,
	product,
	productType,
	run,
	source,
	store,
} from "#/server/db/schema.server";
import { chainIdBySlug } from "#/server/db/seed.server";
import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { noRoutes } from "#/test/fake-adapter.server";
import type { Observation } from "../types.server";
import {
	createKzpFileAdapter,
	observationsOf,
	kzpFile as registered,
} from "./index.server";
import { dbLedger } from "./ledger.server";
import {
	amountMinor,
	chainOfFile,
	kzpSize,
	linkedDates,
	readRow,
	readZip,
} from "./parse.server";

const fixtures = join(import.meta.dir, "fixtures");
const samplePath = join(fixtures, "2026-12-20-sample.zip");

describe("kzp-file parsing", () => {
	test("collect.bg-government-file: /opendata links 14 days of ZIPs, oldest first", async () => {
		const html = await readFile(join(fixtures, "opendata.html"), "utf8");
		const dates = linkedDates(html);
		expect(dates).toHaveLength(14);
		expect(dates[0]).toBe("2026-12-08");
		expect(dates.at(-1)).toBe("2026-12-21");
	});

	test("collect.bg-government-file: the Chain comes from the ЕИК in the file name", () => {
		expect(chainOfFile("Кауфланд България_131129282.csv")).toEqual({
			eik: "131129282",
			name: "Кауфланд България",
		});
		expect(chainOfFile("КОМЕ СВА (КОМЕ ООД)_030466961.csv")?.eik).toBe(
			"030466961",
		);
		expect(chainOfFile("readme.txt")).toBeNull();
	});

	test("collect.bg-government-file: amounts read with a dot, a comma, a bare dot and six places", () => {
		expect(amountMinor("1.73")).toBe(173);
		expect(amountMinor("7,72")).toBe(772);
		expect(amountMinor("1.")).toBe(100);
		expect(amountMinor("6.030000")).toBe(603);
		expect(amountMinor("")).toBeNull();
		expect(amountMinor("abc")).toBeNull();
	});

	test("collect.bg-government-file: a row pads a 4-digit EKATTE, treats promo 0 as none and rejects a bad category", () => {
		expect(
			readRow(["3928", "гр. Берковица", "Мляко 1л", "395003", "6", "1.56", ""]),
		).toMatchObject({ settlementCode: "03928", promoMinor: null });
		expect(
			readRow(["68134", "K", "Мляко", "00400228", "6", "1.73", "0"]),
		).toMatchObject({ shelfMinor: 173, promoMinor: null });
		expect(readRow(["68134", "K", "Мляко", "1", "--", "1.73", ""])).toBeTypeOf(
			"string",
		);
	});

	test("price.unit-price: a loose item sold by the kg is 1 kg, whatever sack or tin size the name gives", () => {
		const kg: Size = { quantity: 1000, unit: "g", packCount: 1 };
		expect(kzpSize("МУРГАШ ИЗВАРА КГ/ 5КГ ПЛИК")).toEqual(kg);
		expect(kzpSize("БЕЛ  КРАВЕ СИРЕНЕ БЕЛИИСА / 8КГ/ БСС")).toEqual(kg);
		expect(kzpSize("БЕЛ КРЕНВИРШИ ЛЕКИ /2Х2,5КГ")).toEqual(kg);
		expect(kzpSize("Домати на клонка кг")).toEqual(kg);
		expect(kzpSize("Кашкавал от кр. мляко РАФТИС,нас.кг")).toEqual(kg);
		expect(kzpSize("Мис Милк Кашкавал Ръчен 300гр вак. на кг")).toEqual(kg);
		expect(kzpSize("КАРТОФИ БЪЛГАРИЯ /КГ/")).toEqual(kg);
		// A pack size stays the pack size.
		expect(kzpSize("СОЛ 1 КГ МОРСКА  КРИСТАЛНА ПРОМАР")).toEqual(kg);
		expect(kzpSize("Картофи 5 кг")).toEqual({
			quantity: 5000,
			unit: "g",
			packCount: 1,
		});
		expect(kzpSize("Брашно МЕЛКО тип 500 1кг")).toEqual(kg);
		expect(kzpSize("ВАКСИГРИП ТЕТРА ШПР АМП 15МКГ 0.5МЛ")).toEqual({
			quantity: 0.5,
			unit: "ml",
			packCount: 1,
		});
	});

	test("collect.bg-government-file: the sample ZIP reads every Chain's rows, categories 1 to 101", async () => {
		const categories = new Set<number>();
		const chains: string[] = [];
		let skipped = 0;
		for await (const file of readZip(
			new Uint8Array(await readFile(samplePath)),
		)) {
			if (typeof file === "string") continue;
			chains.push(file.chain.eik);
			for await (const row of file.rows)
				if (typeof row === "string") skipped += 1;
				else categories.add(row.category);
		}
		expect(chains).toContain("131129282");
		expect(chains).toContain("131071587");
		expect(categories.size).toBe(101);
		expect(skipped).toBe(4);
	});

	test("product.photo: kzp-file gives no photo, since the government file's 7 columns hold none", async () => {
		const zip = new Uint8Array(await readFile(samplePath));
		const header = [
			"Населено място",
			"Търговски обект",
			"Наименование на продукта",
			"Код на продукта",
			"Категория",
			"Цена на дребно",
			"Цена в промоция",
		].join(",");
		for (const [name, body] of Object.entries(unzipSync(zip))) {
			const first = strFromU8(body)
				.replace(/^\uFEFF/, "")
				.split(/\r?\n/)[0];
			expect(`${name}: ${first?.replaceAll('"', "").trim()}`).toBe(
				`${name}: ${header}`,
			);
		}
		let rows = 0;
		for await (const file of readZip(zip)) {
			if (typeof file === "string") continue;
			for await (const row of file.rows) {
				if (typeof row === "string") continue;
				rows += 1;
				for (const o of observationsOf(row, file.chain, new Map()))
					expect(o.product.imageUrl).toBeUndefined();
			}
		}
		expect(rows).toBeGreaterThan(0);
	});
});

/** A ZIP built from the sample with each CSV's text changed by `edit`. */
async function editedSample(
	edit: (name: string, text: string) => string,
): Promise<Uint8Array> {
	const files = unzipSync(new Uint8Array(await readFile(samplePath)));
	const out: Record<string, Uint8Array> = {};
	for (const [name, body] of Object.entries(files))
		out[name] = strToU8(edit(name, strFromU8(body)));
	return zipSync(out);
}

/** An archive that records the order of `put`. */
function recordingArchive(): RunArchive & {
	store: Map<string, Uint8Array>;
	puts: string[];
} {
	const inner = memoryArchive();
	const puts: string[] = [];
	return {
		...inner,
		async put(key, body, contentType) {
			puts.push(key);
			return inner.put(key, body, contentType);
		},
		puts,
	};
}

describe.skipIf(!testAdminUrl)("kzp-file runs", () => {
	let database: SeededDatabase;
	let scratch: string;
	const adapter = () =>
		createKzpFileAdapter({ ledger: () => dbLedger(database.db) });

	beforeAll(async () => {
		database = await seededTestDatabase("kzp_file");
		scratch = await mkdtemp(join(tmpdir(), "basket-kzp-"));
	});

	afterAll(async () => {
		await database?.drop();
		if (scratch) await rm(scratch, { recursive: true });
	});

	async function storeId(chainId: string, key: string): Promise<string> {
		const [row] = await database.db
			.select({ id: store.id })
			.from(store)
			.where(and(eq(store.chainId, chainId), eq(store.externalKey, key)));
		if (!row) throw new Error(`no store ${key}`);
		return row.id;
	}

	describe("loading 2026-12-20", () => {
		const queued: string[][] = [];
		const archive = recordingArchive();

		beforeAll(async () => {
			// Every date the page links is held already, so this run fetches only its own day.
			const ledger = dbLedger(database.db);
			const html = await readFile(join(fixtures, "opendata.html"), "utf8");
			for (const d of linkedDates(html))
				if (d !== "2026-12-20")
					await ledger.recordArchived({
						fileDate: d,
						archiveKey: `kzp/${d}.zip`,
						bytes: 1,
						sha256: "x",
					});
			const finished = await runSource({
				db: database.db,
				adapter: adapter(),
				forDate: "2026-12-20",
				mode: { kind: "fixtures", dir: fixtures },
				routes: noRoutes,
				archive,
				activeTypes: [],
				onNewProducts: async (ids) => {
					queued.push(ids);
				},
			});
			expect(finished).toMatchObject({
				outcome: "ok",
				requestsByStatus: { "200": 2 },
				archiveKey: "kzp/2026-12-20.zip",
			});
			expect(finished.itemsSkipped).toBe(4);
		});

		test("price.unit-price: a loose Billa item priced per kg is loaded as 1 kg, not its sack size", async () => {
			const rows = await database.db
				.select({
					name: product.name,
					sizeQuantity: product.sizeQuantity,
					sizeUnit: product.sizeUnit,
					packCount: product.packCount,
				})
				.from(product)
				.where(
					inArray(product.name, [
						"МУРГАШ ИЗВАРА КГ/ 5КГ ПЛИК",
						"БЕЛ  КРАВЕ СИРЕНЕ БЕЛИИСА / 8КГ/ БСС",
					]),
				);
			expect(rows).toHaveLength(2);
			for (const row of rows)
				expect(row).toMatchObject({
					sizeQuantity: 1000,
					sizeUnit: "g",
					packCount: 1,
				});
		});

		test("collect.bg-government-file: a Sofia Store gets its Shelf price and its Promo price with may_include_card", async () => {
			const fantastico = await chainIdBySlug(database.db, "BG", "fantastico");
			const [byEik] = await database.db
				.select({ id: chain.id })
				.from(chain)
				.where(eq(chain.kzpEik, "206255903"));
			const chainId = byEik?.id ?? fantastico;
			const sofiaStore = await storeId(chainId, "Ф01 - УЛ. ОБОРИЩЕ №72");
			const rows = await database.db
				.select({
					kind: price.kind,
					amount: price.amountMinor,
					card: price.mayIncludeCard,
					seenFrom: price.seenFrom,
				})
				.from(price)
				.innerJoin(product, eq(product.id, price.productId))
				.where(and(eq(price.storeId, sofiaStore), eq(product.code, "002036")))
				.orderBy(price.kind);
			expect(rows).toEqual([
				{ kind: "shelf", amount: 178, card: false, seenFrom: "2026-12-20" },
				{ kind: "promo", amount: 139, card: true, seenFrom: "2026-12-20" },
			]);
		});

		test("collect.bg-government-file: non-watched Stores and Products are loaded but get no Prices", async () => {
			const billa = await database.db
				.select({ id: chain.id })
				.from(chain)
				.where(eq(chain.kzpEik, "130007884"));
			const billaId = billa[0]?.id;
			if (!billaId) throw new Error("no Billa chain");
			const pazardzhik = await storeId(
				billaId,
				"Билла 301 ПАЗАРДЖИК ЛЮБЕН БОЯНОВ 1",
			);
			const [row] = await database.db
				.select({ settlement: store.settlementCode })
				.from(store)
				.where(eq(store.id, pazardzhik));
			expect(row?.settlement).toBe("55155");
			const prices = await database.db
				.select()
				.from(price)
				.where(eq(price.storeId, pazardzhik));
			expect(prices).toHaveLength(0);
			const products = await database.db
				.select()
				.from(product)
				.where(eq(product.chainId, billaId));
			expect(products.length).toBeGreaterThan(0);
			// T Market's 4-digit code is stored padded.
			const [berkovitsa] = await database.db
				.select({ settlement: store.settlementCode })
				.from(store)
				.where(eq(store.externalKey, "гр. Берковица, ул. Александровскa 65б"));
			expect(berkovitsa?.settlement).toBe("03928");
		});

		test("product.photo: a kzp-file run stores every Product it creates without a photo", async () => {
			const rows = await database.db
				.select({ imageUrl: product.imageUrl })
				.from(product);
			expect(rows.length).toBeGreaterThan(0);
			expect(rows.filter((r) => r.imageUrl !== null)).toEqual([]);
		});

		test("collect.bg-government-file: a Chain is found or created by the ЕИК in the file name", async () => {
			const kaufland = await chainIdBySlug(database.db, "BG", "kaufland");
			const [milk] = await database.db
				.select({ chainId: product.chainId })
				.from(product)
				.where(eq(product.code, "00400228"));
			expect(milk?.chainId).toBe(kaufland);
			const [pharmacy] = await database.db
				.select()
				.from(chain)
				.where(eq(chain.kzpEik, "203105528"));
			expect(pharmacy).toMatchObject({
				countryCode: "BG",
				name: "Нове Фарм (МЕДЕЯ 2222 ООД)",
			});
			// A decimal comma is read: 7,72 is 772 cents.
			const [pharmacyPrice] = await database.db
				.select({ amount: price.amountMinor })
				.from(price)
				.innerJoin(product, eq(product.id, price.productId))
				.where(
					and(eq(product.chainId, pharmacy?.id ?? ""), eq(product.code, "95")),
				);
			expect(pharmacyPrice?.amount).toBe(772);
		});

		test("type.seeded-from-government-list: each row's category assigns its seeded type as a fixed rule and queues types.assign", async () => {
			const [milkType] = await database.db
				.select({ id: productType.id })
				.from(productType)
				.where(eq(productType.kzpCategory, 6));
			const [milk] = await database.db
				.select()
				.from(product)
				.where(and(eq(product.code, "00400228"), isNull(product.supersededBy)));
			expect(milk).toMatchObject({
				productTypeId: milkType?.id,
				typeSource: "rule",
				typeAssignedAt: null,
				sizeQuantity: 1000,
				sizeUnit: "ml",
			});
			expect(queued).toHaveLength(1);
			expect(queued[0]).toContain(
				await chainIdBySlug(database.db, "BG", "kaufland"),
			);
		});

		test("collect.archive-government-file: the ZIP is in the Bucket unchanged with its kzp_file row, marked loaded", async () => {
			const sample = new Uint8Array(await readFile(samplePath));
			expect(archive.store.get("kzp/2026-12-20.zip")).toEqual(sample);
			const [row] = await database.db
				.select()
				.from(kzpFile)
				.where(eq(kzpFile.fileDate, "2026-12-20"));
			expect(row).toMatchObject({
				archiveKey: "kzp/2026-12-20.zip",
				bytes: sample.byteLength,
			});
			expect(row?.sha256).toMatch(/^[0-9a-f]{64}$/);
			expect(row?.loadedRunId).not.toBeNull();
		});

		test("collect.records-run: a rerun of a day that ended ok keeps that Run and marks the file loaded by the rerun", async () => {
			const [before] = await database.db
				.select()
				.from(kzpFile)
				.where(eq(kzpFile.fileDate, "2026-12-20"));
			const again = await runSource({
				db: database.db,
				adapter: adapter(),
				forDate: "2026-12-20",
				mode: { kind: "fixtures", dir: fixtures },
				routes: noRoutes,
				archive,
				activeTypes: [],
			});
			expect(again.outcome).toBe("ok");
			expect(again.id).not.toBe(before?.loadedRunId);
			const [after] = await database.db
				.select()
				.from(kzpFile)
				.where(eq(kzpFile.fileDate, "2026-12-20"));
			expect(after?.loadedRunId).toBe(again.id);
			const [first] = await database.db
				.select({ outcome: run.outcome })
				.from(run)
				.where(eq(run.id, before?.loadedRunId ?? ""));
			expect(first?.outcome).toBe("ok");
		});
	});

	test("collect.bg-government-file: a renamed Store is a new Store", async () => {
		const renamed = await editedSample((_, text) =>
			text.replaceAll("Ф01 - УЛ. ОБОРИЩЕ №72", "Ф01 - УЛ. ОБОРИЩЕ 72"),
		);
		const path = join(scratch, "renamed.zip");
		await writeFile(path, renamed);
		const page = join(scratch, "renamed-fixtures");
		await Bun.write(
			join(page, "opendata.html"),
			'<a href="/opendata_files/2026-12-22.zip">22.12.2026</a>',
		);
		const finished = await runSource({
			db: database.db,
			adapter: adapter(),
			forDate: "2026-12-22",
			mode: { kind: "fixtures", dir: page, zip: path },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
		const stores = await database.db
			.select({ key: store.externalKey })
			.from(store)
			.where(
				inArray(store.externalKey, [
					"Ф01 - УЛ. ОБОРИЩЕ №72",
					"Ф01 - УЛ. ОБОРИЩЕ 72",
				]),
			);
		expect(stores).toHaveLength(2);
	});

	test("type.seeded-from-government-list: from retired_on the Source is stopped", async () => {
		const [kzp] = await database.db
			.select()
			.from(source)
			.where(eq(source.slug, "kzp-file"));
		if (!kzp) throw new Error("no kzp-file Source");
		expect(kzp.retiredOn).toBe("2027-08-09");
		expect(
			deriveStatus(kzp, null, { forDate: "2027-08-08" }, "2027-08-08"),
		).toBe("ok");
		expect(
			deriveStatus(kzp, null, { forDate: "2027-08-08" }, "2027-08-09"),
		).toBe("stopped");
		expect(isActive(kzp, "2027-08-09")).toBe(false);
	});

	test("the registered adapter is kzp-file, direct and snapshot", () => {
		expect(registered).toMatchObject({
			slug: "kzp-file",
			transport: "direct",
			coverage: "snapshot",
		});
	});
});

describe.skipIf(!testAdminUrl)("kzp-file archive and catch-up", () => {
	let database: SeededDatabase;
	let scratch: string;
	const adapter = () =>
		createKzpFileAdapter({ ledger: () => dbLedger(database.db) });

	beforeAll(async () => {
		database = await seededTestDatabase("kzp_archive");
		scratch = await mkdtemp(join(tmpdir(), "basket-kzp-archive-"));
	});

	afterAll(async () => {
		await database?.drop();
		if (scratch) await rm(scratch, { recursive: true });
	});

	test("collect.archive-government-file: catch-up fetches every linked ZIP kzp_file lacks, oldest first", async () => {
		const ledger = dbLedger(database.db);
		for (const d of ["2026-12-08", "2026-12-12"])
			await ledger.recordArchived({
				fileDate: d,
				archiveKey: `kzp/${d}.zip`,
				bytes: 1,
				sha256: "x",
			});
		const archive = recordingArchive();
		const finished = await runSource({
			db: database.db,
			adapter: adapter(),
			forDate: "2026-12-21",
			mode: { kind: "fixtures", dir: fixtures, zip: samplePath },
			routes: noRoutes,
			archive,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
		const expected = [
			"09",
			"10",
			"11",
			"13",
			"14",
			"15",
			"16",
			"17",
			"18",
			"19",
			"20",
			"21",
		].map((d) => `kzp/2026-12-${d}.zip`);
		expect(archive.puts).toEqual(expected);
		expect(finished.requestsByStatus).toEqual({ "200": 13 });
		const held = await ledger.archivedDates();
		expect(held.size).toBe(14);
	});

	test("collect.archive-government-file: the ZIP is archived with its kzp_file row before parsing starts", async () => {
		const archive = recordingArchive();
		let checked = false;
		const base = adapter();
		const watching = {
			...base,
			async *collect(ctx: Parameters<typeof base.collect>[0]) {
				for await (const o of base.collect(ctx)) {
					if (!checked) {
						checked = true;
						expect(archive.store.has("kzp/2026-12-07.zip")).toBe(true);
						const rows = await database.db
							.select()
							.from(kzpFile)
							.where(eq(kzpFile.fileDate, "2026-12-07"));
						expect(rows).toHaveLength(1);
					}
					yield o satisfies Observation;
				}
			},
		};
		// 2026-12-07 is not linked any more: an older day loads from the archive
		// only, so link it through a page that names it.
		const page = join(scratch, "fixtures");
		await Bun.write(
			join(page, "opendata.html"),
			'<a href="/opendata_files/2026-12-07.zip">07.12.2026</a>',
		);
		const finished = await runSource({
			db: database.db,
			adapter: watching,
			forDate: "2026-12-07",
			mode: { kind: "fixtures", dir: page, zip: samplePath },
			routes: noRoutes,
			archive,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("ok");
		expect(checked).toBe(true);
	});

	test("collect.archive-government-file: a ZIP that fails to parse is still archived and recorded", async () => {
		const sample = new Uint8Array(await readFile(samplePath));
		const broken = join(scratch, "broken.zip");
		await writeFile(broken, sample.subarray(0, 2_000));
		const page = join(scratch, "broken-fixtures");
		await Bun.write(
			join(page, "opendata.html"),
			'<a href="/opendata_files/2026-12-06.zip">06.12.2026</a>',
		);
		const archive = recordingArchive();
		const finished = await runSource({
			db: database.db,
			adapter: adapter(),
			forDate: "2026-12-06",
			mode: { kind: "fixtures", dir: page, zip: broken },
			routes: noRoutes,
			archive,
			activeTypes: [],
		});
		expect(finished.outcome).toBe("failed");
		expect(finished.stopReason).toStartWith("parse_error: ");
		expect(archive.store.get("kzp/2026-12-06.zip")?.byteLength).toBe(2_000);
		const [row] = await database.db
			.select()
			.from(kzpFile)
			.where(eq(kzpFile.fileDate, "2026-12-06"));
		expect(row?.bytes).toBe(2_000);
		expect(row?.loadedRunId).toBeNull();
	});

	test("collect.bg-government-file: a missing previous-day ZIP ends failed with file_missing", async () => {
		const finished = await runSource({
			db: database.db,
			adapter: adapter(),
			forDate: "2026-12-22",
			mode: { kind: "fixtures", dir: fixtures },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished.outcome).toBe("failed");
		expect(finished.stopReason).toBe("file_missing: 2026-12-22");
		expect(finished.pricesSeen).toBe(0);
	});

	test("collect.bg-government-file: a linked ZIP that answers 404 ends failed with file_missing", async () => {
		const page = join(scratch, "missing-fixtures");
		await Bun.write(
			join(page, "opendata.html"),
			'<a href="/opendata_files/2026-12-05.zip">05.12.2026</a>',
		);
		const finished = await runSource({
			db: database.db,
			adapter: adapter(),
			forDate: "2026-12-05",
			mode: { kind: "fixtures", dir: page },
			routes: noRoutes,
			archive: memoryArchive(),
			activeTypes: [],
		});
		expect(finished).toMatchObject({
			outcome: "failed",
			requestsByStatus: { "200": 1, "404": 1 },
		});
		expect(finished.stopReason).toBe("file_missing: 2026-12-05");
	});
});
