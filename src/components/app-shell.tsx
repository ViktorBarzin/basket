import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import type { ReactNode } from "react";

import { app } from "#/app.config";
import { type Language, useLanguage } from "#/lib/i18n";
import { cn } from "#/lib/utils";
import type { PageAccess } from "#/server/access.functions";

const LANGUAGES: ReadonlyArray<{
	code: Language;
	short: string;
	name: string;
}> = [
	{ code: "en", short: "EN", name: "English" },
	{ code: "bg", short: "BG", name: "Български" },
];

/**
 * The frame of every member page: the app bar with the language switch, the
 * nav, and who is signed in. Prices, Product types and Sources are shared
 * data, so collection runs and type changes arrive over SSE for every
 * member (topic null); with realtime off, pages refetch every app.pollMs.
 */
export function AppShell({
	status,
	children,
}: {
	status: PageAccess;
	children: ReactNode;
}) {
	const queryClient = useQueryClient();
	useRealtimeInvalidation({ queryClient, enabled: status.realtime });
	const { t } = useLanguage();
	return (
		<div className="flex min-h-dvh flex-col">
			<header className="receipt-edge sticky top-0 z-10 bg-paper shadow-[0_1px_0_var(--border)]">
				<div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 pt-3">
					<Link
						to="/"
						className="flex items-center gap-2"
						aria-label={app.displayName}
					>
						<span
							aria-hidden="true"
							className="grid size-7 -rotate-6 place-items-center rounded-sm bg-tag font-display text-sm font-black text-tag-foreground shadow-sm"
						>
							B
						</span>
						<span className="font-display text-xl font-bold tracking-tight uppercase">
							{app.displayName}
						</span>
					</Link>
					<LanguageSwitch />
				</div>
				<nav
					aria-label={app.displayName}
					className="mx-auto flex max-w-2xl gap-1 px-3 pt-2 pb-2 text-sm"
				>
					<NavLink to="/types">{t("nav.types")}</NavLink>
					<NavLink to="/sources">{t("nav.sources")}</NavLink>
				</nav>
			</header>
			<main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-5 px-4 pt-6 pb-10">
				{children}
			</main>
			<footer className="border-t border-dashed">
				<div className="mx-auto flex max-w-2xl flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-4 text-sm text-muted-foreground">
					<span className="min-w-0 break-all" data-testid="username">
						{status.username}
					</span>
					<span className="flex gap-4">
						<Link className="underline" to="/agents">
							{t("nav.agents")}
						</Link>
						{status.admin ? (
							<a className="underline" href="/admin">
								{t("nav.admin")}
							</a>
						) : null}
						{status.signOutUrl ? (
							<a className="underline" href={status.signOutUrl}>
								{t("nav.signOut")}
							</a>
						) : null}
					</span>
				</div>
			</footer>
		</div>
	);
}

function NavLink({
	to,
	children,
}: {
	to: "/types" | "/sources";
	children: ReactNode;
}) {
	return (
		<Link
			to={to}
			className="rounded-full px-3 py-1.5 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[status=active]:bg-foreground data-[status=active]:text-background"
		>
			{children}
		</Link>
	);
}

function LanguageSwitch() {
	const { language, setLanguage, t } = useLanguage();
	return (
		<fieldset className="flex rounded-full border bg-background p-0.5 text-xs font-semibold">
			<legend className="sr-only">{t("nav.language")}</legend>
			{LANGUAGES.map((l) => (
				<button
					key={l.code}
					type="button"
					lang={l.code}
					aria-label={l.name}
					aria-pressed={language === l.code}
					onClick={() => setLanguage(l.code)}
					className={cn(
						"rounded-full px-2.5 py-1 transition-colors",
						language === l.code
							? "bg-foreground text-background"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{l.short}
				</button>
			))}
		</fieldset>
	);
}
