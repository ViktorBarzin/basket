/**
 * A Shopper's settings (data-model.md `shopper_settings`, research R10).
 * The row is made on the first visit, with the language the browser asks
 * for first; the Shopper's choice on /settings replaces it. A change
 * publishes `settingsKeys` to the owner's own topic.
 */
import { eq, sql } from "drizzle-orm";

import type { Language } from "#/lib/i18n";
import { settingsKeys } from "#/lib/query-keys";
import { shopperSettings as settings } from "./db/schema.server";
import type { Db } from "./db.server";
import { realtime } from "./realtime.server";
import { topicOf } from "./receipts/common.server";

export interface ShopperSettings {
	language: Language;
}

/** "bg" when Bulgarian ranks above English in Accept-Language, else "en". */
export function languageFromHeader(header: string | null): Language {
	if (!header) return "en";
	const ranked = header
		.split(",")
		.map((part) => {
			const [tag = "", ...params] = part.trim().toLowerCase().split(";");
			const q = params.find((p) => p.trim().startsWith("q="));
			return { tag, q: q ? Number(q.trim().slice(2)) : 1 };
		})
		.filter((r) => r.tag.startsWith("bg") || r.tag.startsWith("en"))
		.sort((a, b) => b.q - a.q);
	return ranked[0]?.tag.startsWith("bg") ? "bg" : "en";
}

/** The Shopper's settings, made from `acceptLanguage` on the first visit. */
export async function shopperSettings(
	db: Db,
	sub: string,
	acceptLanguage: string | null,
): Promise<ShopperSettings> {
	await db
		.insert(settings)
		.values({ sub, language: languageFromHeader(acceptLanguage) })
		.onConflictDoNothing();
	const [row] = await db
		.select({ language: settings.language })
		.from(settings)
		.where(eq(settings.sub, sub));
	return { language: row?.language ?? "en" };
}

export async function setLanguage(
	db: Db,
	sub: string,
	language: Language,
): Promise<ShopperSettings> {
	await db.transaction(async (tx) => {
		await tx
			.insert(settings)
			.values({ sub, language })
			.onConflictDoUpdate({
				target: settings.sub,
				set: { language: sql`excluded.language` },
			});
		await realtime.publishInTx(tx, topicOf(sub), {
			type: "invalidate",
			keys: [settingsKeys.all],
			source: null,
		});
	});
	return { language };
}
