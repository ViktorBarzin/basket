/**
 * The Shopper's language, kept in a cookie so the server renders each page
 * in it. With no cookie yet, a signed-in Shopper gets the language of their
 * settings row (made from Accept-Language on the first visit); a visitor
 * gets English. Choosing needs no sign-in: it is only a display choice.
 */
import { createServerFn } from "@tanstack/react-start";
import { getCookie, getRequest, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { LANGUAGE_COOKIE, type Language, parseLanguage } from "#/lib/i18n";
import { ownSub } from "./agent/shopper.server";
import { appAuth } from "./auth.server";
import { pool } from "./db.server";
import { shopperSettings } from "./settings.server";

export const getLanguage = createServerFn({ method: "GET" }).handler(
	async (): Promise<Language> => {
		const cookie = getCookie(LANGUAGE_COOKIE);
		if (cookie) return parseLanguage(cookie);
		const request = getRequest();
		const user = await appAuth.resolveUser(request);
		if (!user) return "en";
		const settings = await shopperSettings(
			pool.getDb(),
			ownSub(user),
			request.headers.get("accept-language"),
		);
		return settings.language;
	},
);

/** Keeps the choice for a year. */
export const saveLanguage = createServerFn({ method: "POST" })
	.validator(z.object({ language: z.enum(["en", "bg"]) }))
	.handler(({ data }): Language => {
		setCookie(LANGUAGE_COOKIE, data.language, {
			path: "/",
			maxAge: 31_536_000,
			sameSite: "lax",
			httpOnly: true,
		});
		return data.language;
	});
