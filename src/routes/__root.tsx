import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Outlet,
	Scripts,
	useLocation,
	useMatch,
} from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import { Button, useSidebar } from "@viktorbarzin/ui";
import { colorModeScript } from "@viktorbarzin/ui/mode";
import { AppShell, type NavItem } from "@viktorbarzin/ui/shell";
import {
	BotIcon,
	ChartColumnIcon,
	DatabaseIcon,
	HomeIcon,
	LayoutGridIcon,
	ListChecksIcon,
	ReceiptIcon,
	SettingsIcon,
	ShieldIcon,
	SplitIcon,
	StoreIcon,
	TagsIcon,
} from "lucide-react";
import { type ReactNode, useEffect } from "react";

import { app } from "#/app.config";
import { AppLink } from "#/components/app-link";
import { Telemetry } from "#/components/telemetry";
import { type Language, LanguageProvider, useLanguage } from "#/lib/i18n";
import { getAccessStatus, type PageAccess } from "#/server/access.functions";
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
	// Telemetry settings, the language and who is signed in, once per
	// document load (sign-in and sign-out reload the page; the language
	// switch changes it in place).
	loader: async () => {
		const [telemetry, language, access] = await Promise.all([
			getTelemetrySettings(),
			getLanguage(),
			getAccessStatus({ data: { returnTo: "/" } }),
		]);
		return { telemetry, language, access };
	},
	staleTime: Number.POSITIVE_INFINITY,
	shellComponent: RootDocument,
	component: Root,
});

function Root() {
	const { telemetry, language, access } = Route.useLoaderData();
	return (
		<LanguageProvider
			initial={language}
			save={(next) => saveLanguage({ data: { language: next } })}
		>
			<Telemetry settings={telemetry} />
			<Frame access={access}>
				<Outlet />
			</Frame>
		</LanguageProvider>
	);
}

/**
 * Members get the App shell: a sidebar on desktop, a tab bar on phones.
 * Everyone else sees the landing and waiting pages, which draw their own
 * frame inside the root that the theme isolates for Base UI
 * (data-app-root). Prices, Product types and Sources are shared data, so
 * collection runs and type changes arrive over SSE for every member (topic
 * null); with realtime off, pages refetch every app.pollMs.
 */
function Frame({
	access,
	children,
}: {
	access: PageAccess;
	children: ReactNode;
}) {
	const member = access.signedIn && access.member;
	const queryClient = useQueryClient();
	useRealtimeInvalidation({
		queryClient,
		enabled: member && access.realtime,
	});
	const { t } = useLanguage();
	const { pathname } = useLocation();
	if (!member) return <div data-app-root="">{children}</div>;
	return (
		<AppShell
			appName={app.displayName}
			nav={navItems(pathname, access.admin, t)}
			LinkComponent={AppLink}
			sidebarFooter={<Account access={access} />}
		>
			<CloseMenuOnNavigate pathname={pathname} />
			{children}
		</AppShell>
	);
}

/**
 * Closes the phone menu sheet when the page changes, so a destination
 * picked from it shows at once. Workaround: AppShell in @viktorbarzin/ui
 * 0.1.0 leaves the sheet open after a nav link is clicked (reported as a
 * library gap). Remove this once AppShell closes the sheet itself.
 */
function CloseMenuOnNavigate({ pathname }: { pathname: string }) {
	const { setOpenMobile } = useSidebar();
	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
	useEffect(() => {
		setOpenMobile(false);
	}, [pathname, setOpenMobile]);
	return null;
}

/**
 * The app's navigation: one list for the desktop sidebar and the phone tab
 * bar. The tab bar holds the five a Shopper uses most; the rest open from
 * the menu button on each page.
 */
function navItems(
	pathname: string,
	admin: boolean,
	t: ReturnType<typeof useLanguage>["t"],
): NavItem[] {
	const items: NavItem[] = [
		{ label: t("nav.home"), icon: HomeIcon, to: "/" },
		{ label: t("nav.receipts"), icon: ReceiptIcon, to: "/receipts" },
		{ label: t("nav.due"), icon: ListChecksIcon, to: "/due" },
		{ label: t("nav.split"), icon: SplitIcon, to: "/split", phone: false },
		{ label: t("nav.stores"), icon: StoreIcon, to: "/stores", phone: false },
		{ label: t("nav.explore"), icon: ChartColumnIcon, to: "/explore" },
		{ label: t("nav.types"), icon: TagsIcon, to: "/types", phone: false },
		{
			label: t("nav.categories"),
			icon: LayoutGridIcon,
			to: "/categories",
			phone: false,
		},
		{
			label: t("nav.sources"),
			icon: DatabaseIcon,
			to: "/sources",
			phone: false,
		},
		{ label: t("nav.agents"), icon: BotIcon, to: "/agents", phone: false },
		{ label: t("nav.settings"), icon: SettingsIcon, to: "/settings" },
		...(admin
			? [
					{
						label: t("nav.admin"),
						icon: ShieldIcon,
						to: "/admin",
						phone: false,
					},
				]
			: []),
	];
	return items.map((item) => ({
		...item,
		active:
			item.to === "/"
				? pathname === "/"
				: pathname === item.to || pathname.startsWith(`${item.to}/`),
	}));
}

const LANGUAGES: ReadonlyArray<{
	code: Language;
	short: string;
	name: string;
}> = [
	{ code: "en", short: "EN", name: "English" },
	{ code: "bg", short: "BG", name: "Български" },
];

/** The sidebar's foot: the language switch, who is signed in, and sign-out. */
function Account({ access }: { access: PageAccess }) {
	const { language, setLanguage, t } = useLanguage();
	return (
		<div className="flex flex-col gap-2 px-2 pb-1 text-sm group-data-[collapsible=icon]:hidden">
			<fieldset className="flex gap-1 self-start">
				<legend className="sr-only">{t("nav.language")}</legend>
				{LANGUAGES.map((l) => (
					<Button
						key={l.code}
						variant={language === l.code ? "default" : "outline"}
						size="sm"
						lang={l.code}
						aria-label={l.name}
						aria-pressed={language === l.code}
						onClick={() => setLanguage(l.code)}
						className="max-md:h-11"
					>
						{l.short}
					</Button>
				))}
			</fieldset>
			<span
				className="min-w-0 break-all text-muted-foreground"
				data-testid="username"
			>
				{access.username}
			</span>
			{access.signOutUrl ? (
				<a className="self-start underline" href={access.signOutUrl}>
					{t("nav.signOut")}
				</a>
			) : null}
		</div>
	);
}

/**
 * colorModeScript sets the remembered light or dark mode on <html> before
 * the first paint (mode.no-flash); suppressHydrationWarning is for that
 * attribute. AppShell renders the one Toaster.
 */
function RootDocument({ children }: { children: ReactNode }) {
	// The error page renders without loader data: English then.
	const language =
		useMatch({ from: "__root__", shouldThrow: false })?.loaderData?.language ??
		"en";
	return (
		<html lang={language} suppressHydrationWarning>
			<head>
				{/* biome-ignore lint/security/noDangerouslySetInnerHtml: the library's constant pre-paint script */}
				<script dangerouslySetInnerHTML={{ __html: colorModeScript }} />
				<HeadContent />
			</head>
			<body>
				{children}
				<Scripts />
			</body>
		</html>
	);
}
