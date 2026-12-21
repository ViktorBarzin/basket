/**
 * The Shopper's language, kept in a cookie so the server renders each page
 * in it. No sign-in needed: it is only a display choice.
 */
import { createServerFn } from "@tanstack/react-start";
import { getCookie, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { LANGUAGE_COOKIE, type Language, parseLanguage } from "#/lib/i18n";

export const getLanguage = createServerFn({ method: "GET" }).handler(
	(): Language => parseLanguage(getCookie(LANGUAGE_COOKIE)),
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
