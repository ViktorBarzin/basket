/**
 * The `kzp_file` ledger (data-model.md `kzp_file.*`): one row per archived
 * ZIP, written right after the ZIP is in the Bucket and before it is parsed
 * (collect.archive-government-file), so outcome.bg-file-every-day can be
 * checked against it. Also gives the seeded Product type of each КЗП
 * category (type.seeded-from-government-list).
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";

import { kzpFile, productType, run, source } from "../../db/schema.server";
import type { Db } from "../../db.server";

export const KZP_SLUG = "kzp-file";

export interface ArchivedFile {
	fileDate: string;
	archiveKey: string;
	bytes: number;
	sha256: string;
}

export interface KzpLedger {
	/** The file dates already archived. */
	archivedDates(): Promise<Set<string>>;
	/** Records an archived ZIP; a second call for the same date changes nothing. */
	recordArchived(file: ArchivedFile): Promise<void>;
	/** Points the file of `fileDate` at the kzp-file Run of that date. */
	markLoaded(fileDate: string): Promise<void>;
	/** КЗП category (1 to 101) to its seeded Product type id. */
	typeIdsByCategory(): Promise<Map<number, string>>;
}

export function dbLedger(db: Db): KzpLedger {
	return {
		async archivedDates() {
			const rows = await db
				.select({ fileDate: kzpFile.fileDate })
				.from(kzpFile);
			return new Set(rows.map((r) => r.fileDate));
		},
		async recordArchived(file) {
			await db.insert(kzpFile).values(file).onConflictDoNothing();
		},
		async markLoaded(fileDate) {
			await db
				.update(kzpFile)
				.set({
					loadedRunId: sql`(select ${run.id} from ${run}
						join ${source} on ${source.id} = ${run.sourceId}
						where ${source.slug} = ${KZP_SLUG}
							and ${run.forDate} = ${fileDate}
							and ${run.coverage} = 'snapshot')`,
				})
				.where(eq(kzpFile.fileDate, fileDate));
		},
		async typeIdsByCategory() {
			const rows = await db
				.select({ id: productType.id, category: productType.kzpCategory })
				.from(productType)
				.where(and(isNotNull(productType.kzpCategory)));
			const map = new Map<number, string>();
			for (const r of rows) if (r.category !== null) map.set(r.category, r.id);
			return map;
		},
	};
}
