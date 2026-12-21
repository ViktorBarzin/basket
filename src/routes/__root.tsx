import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
	useMatch,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { app } from "#/app.config";
import { Telemetry } from "#/components/telemetry";
import { LanguageProvider } from "#/lib/i18n";
import { getLanguage, saveLanguage } from "#/server/language.functions";
import { getTelemetrySettings } from "#/server/telemetry.functions";
import appCss from "../styles.css?url";

interface RouterContext {
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: app.displayName },
		],
		links: [
			{ rel: "stylesheet", href: appCss },
			{ rel: "icon", href: "/favicon.ico" },
		],
	}),
	// Telemetry settings and the language, once per document load (sign-in
	// reloads the page; the language switch changes it in place).
	loader: async () => {
		const [telemetry, language] = await Promise.all([
			getTelemetrySettings(),
			getLanguage(),
		]);
		return { telemetry, language };
	},
	staleTime: Number.POSITIVE_INFINITY,
	shellComponent: RootDocument,
	component: Root,
});

function Root() {
	const { telemetry, language } = Route.useLoaderData();
	return (
		<LanguageProvider
			initial={language}
			save={(next) => saveLanguage({ data: { language: next } })}
		>
			<Telemetry settings={telemetry} />
			<Outlet />
		</LanguageProvider>
	);
}

function RootDocument({ children }: { children: ReactNode }) {
	// The error page renders without loader data: English then.
	const language =
		useMatch({ from: "__root__", shouldThrow: false })?.loaderData?.language ??
		"en";
	return (
		<html lang={language}>
			<head>
				<HeadContent />
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	);
}
