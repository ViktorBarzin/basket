/**
 * Which language a page renders in (shopper.language, research R10). A
 * signed-in Shopper's settings row is the one record of their choice, so
 * every device follows the last choice made on any of them. The cookie
 * holds a visitor's choice and seeds the row on a Shopper's first visit,
 * before Accept-Language does.
 */
import { type Language, parseLanguage } from "#/lib/i18n";
import type { Db } from "./db.server";
import { setLanguage, shopperSettings } from "./settings.server";

/** `sub` is null for a visitor. */
export async function pageLanguage(
	db: Db,
	sub: string | null,
	cookie: string | undefined,
	acceptLanguage: string | null,
): Promise<Language> {
	if (sub === null) return cookie ? parseLanguage(cookie) : "en";
	const settings = await shopperSettings(db, sub, cookie ?? acceptLanguage);
	return settings.language;
}

/** Keeps a signed-in Shopper's choice in their settings row; a visitor's stays in the cookie only. */
export async function chooseLanguage(
	db: Db,
	sub: string | null,
	language: Language,
): Promise<Language> {
	if (sub !== null) await setLanguage(db, sub, language);
	return language;
}
