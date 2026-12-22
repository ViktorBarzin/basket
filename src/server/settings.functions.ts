/**
 * The signed-in Shopper's settings (contracts/ui.md `setLanguage`). The
 * language is kept in shopper_settings and in the cookie the server renders
 * each page with (language.functions.ts).
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";

import { LANGUAGE_COOKIE } from "#/lib/i18n";
import { sessionShopper } from "./agent/session.server";
import { pool } from "./db.server";
import { setLanguage as save, shopperSettings } from "./settings.server";

export const getSettings = createServerFn({ method: "GET" }).handler(
	async () => {
		const shopper = await sessionShopper();
		return shopperSettings(
			pool.getDb(),
			shopper.sub,
			getRequest().headers.get("accept-language"),
		);
	},
);

export const setLanguage = createServerFn({ method: "POST" })
	.validator(z.object({ language: z.enum(["en", "bg"]) }))
	.handler(async ({ data }) => {
		const shopper = await sessionShopper();
		setCookie(LANGUAGE_COOKIE, data.language, {
			path: "/",
			maxAge: 31_536_000,
			sameSite: "lax",
			httpOnly: true,
		});
		return save(pool.getDb(), shopper.sub, data.language);
	});
