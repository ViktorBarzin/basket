/**
 * The page language (language.server.ts). A signed-in Shopper's settings
 * row decides it and the app bar switch writes it there, as /settings
 * does; a visitor's choice lives in the cookie only. Choosing needs no
 * sign-in: for a visitor it is only a display choice.
 */
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequest, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { LANGUAGE_COOKIE, type Language } from "#/lib/i18n";
import { ownSub } from "./agent/shopper.server";
import { appAuth } from "./auth.server";
import { pool } from "./db.server";
import { chooseLanguage, pageLanguage } from "./language.server";

async function callerSub(): Promise<string | null> {
	const user = await appAuth.resolveUser(getRequest());
	return user ? ownSub(user) : null;
}

export const getLanguage = createServerFn({ method: "GET" }).handler(
	async (): Promise<Language> =>
		pageLanguage(
			pool.getDb(),
			await callerSub(),
			getCookie(LANGUAGE_COOKIE),
			getRequest().headers.get("accept-language"),
		),
);

/** Keeps the choice for a year, and in the Shopper's settings when signed in. */
export const saveLanguage = createServerFn({ method: "POST" })
	.validator(z.object({ language: z.enum(["en", "bg"]) }))
	.handler(async ({ data }): Promise<Language> => {
		setCookie(LANGUAGE_COOKIE, data.language, {
			path: "/",
			maxAge: 31_536_000,
			sameSite: "lax",
			httpOnly: true,
		});
		return chooseLanguage(pool.getDb(), await callerSub(), data.language);
	});
