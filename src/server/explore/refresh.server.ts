/**
 * `index.refresh` (research R3): rebuilds `chain_type_best` for one Country
 * and day from `type_best`, and `product_type_photo` (explore.photos), in
 * one transaction, and tells every open tab.
 * Queued when a Run ends `ok` and by a 00:30 schedule in each Country's time
 * zone, since a new day can make Prices stale with no new Run. A Category
 * move needs no refresh: the grid reads each type's Category when it reads.
 */
import { getLogger } from "@viktorbarzin/log";
import { and, eq, sql } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { z } from "zod";

import { app } from "#/app.config";
import { todayIn } from "#/lib/dates";
import { indexKeys } from "#/lib/query-keys";
import { chainTypeBest, productTypePhoto } from "../db/schema.server";
import { seedCountries } from "../db/seed-data.server";
import type { Db } from "../db.server";
import { typePhotoInsert } from "../prices/photos.server";
import { realtime } from "../realtime.server";

export const INDEX_REFRESH = "index.refresh";

const log = getLogger(`${app.slug}.index`);

const refreshData = z.object({
	country: z.enum(["GB", "BG"]),
	day: z.iso.date().optional(),
});

/** Replaces one Country and day; returns how many rows it wrote. */
export async function refreshIndex(
	db: Db,
	country: "GB" | "BG",
	day: string,
): Promise<number> {
	return db.transaction(async (tx) => {
		await tx
			.delete(chainTypeBest)
			.where(
				and(eq(chainTypeBest.countryCode, country), eq(chainTypeBest.day, day)),
			);
		const written = (await tx.execute(sql`
			insert into chain_type_best (
				country_code, day, chain_id, product_type_id,
				best_unit_no_card, best_unit_with_card,
				price_id_no_card, price_id_with_card,
				product_id_no_card, product_id_with_card, store_count
			)
			select ${country}, ${day}::date, t.chain_id, t.product_type_id,
				t.best_unit_no_card, t.best_unit_with_card,
				t.price_id_no_card, t.price_id_with_card,
				t.product_id_no_card, t.product_id_with_card, t.store_count
			from type_best(${country}, ${day}::date, null) t
			returning 1`)) as unknown as unknown[];
		await tx
			.delete(productTypePhoto)
			.where(
				and(
					eq(productTypePhoto.countryCode, country),
					eq(productTypePhoto.day, day),
				),
			);
		await tx.execute(typePhotoInsert(country, day));
		await realtime.publishInTx(tx, null, {
			type: "invalidate",
			keys: [indexKeys.all],
			source: null,
		});
		return written.length;
	});
}

/** Queues a refresh; one waiting job per Country and day. */
export async function queueIndexRefresh(
	boss: PgBoss,
	country: "GB" | "BG",
	day: string,
): Promise<void> {
	await boss.send(
		INDEX_REFRESH,
		{ country, day },
		{ singletonKey: `${country}:${day}` },
	);
}

/** The worker side: the queue, its handler and the 00:30 schedules. */
export async function startIndexJobs({
	boss,
	db,
}: {
	boss: PgBoss;
	db: Db;
}): Promise<void> {
	await boss.createQueue(INDEX_REFRESH, { retryLimit: 2 });
	for (const c of seedCountries)
		await boss.schedule(
			INDEX_REFRESH,
			"30 0 * * *",
			{ country: c.code },
			{ tz: c.timeZone, key: c.code },
		);
	await boss.work(INDEX_REFRESH, { localConcurrency: 1 }, async ([job]) => {
		const data = refreshData.parse(job?.data);
		const tz =
			seedCountries.find((c) => c.code === data.country)?.timeZone ?? "UTC";
		const day = data.day ?? todayIn(tz);
		const rows = await refreshIndex(db, data.country, day);
		log.info("index refreshed", { country: data.country, day, rows });
		return { rows };
	});
}
