import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { TypeSearch } from "#/components/type-search";
import { Button } from "#/components/ui/button";
import type { CountryCode } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { getAccessStatus, type PageAccess } from "#/server/access.functions";

/**
 * The home page. Signed-out visitors see a landing page with a sign-in link
 * (the link comes from the auth object: the app's own on Authentik, the
 * edge's on Cloud), so a public App answers / with 200. People waiting for
 * approval go to /pending; members search the Product types and find the
 * link to Sources.
 */
export const Route = createFileRoute("/")({
	loader: async () => {
		const status = await getAccessStatus({ data: { returnTo: "/" } });
		if (status.signedIn && !status.member) throw redirect({ to: "/pending" });
		return status;
	},
	component: Home,
});

function Home() {
	const status = Route.useLoaderData();
	return status.signedIn ? (
		<MemberHome status={status} />
	) : (
		<Landing signInUrl={status.signInUrl} />
	);
}

function Landing({ signInUrl }: { signInUrl: string }) {
	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
			<span
				aria-hidden="true"
				className="grid size-12 -rotate-6 place-items-center rounded-md bg-tag font-display text-2xl font-black text-tag-foreground shadow"
			>
				B
			</span>
			<h1 className="font-display text-4xl font-bold uppercase">
				{app.displayName}
			</h1>
			<p className="text-muted-foreground">Sign in to use {app.displayName}.</p>
			<Button asChild className="self-start">
				<a href={signInUrl}>Sign in</a>
			</Button>
		</main>
	);
}

function MemberHome({ status }: { status: PageAccess }) {
	const { t } = useLanguage();
	const [country, setCountry] = useState<CountryCode>("GB");
	const [q, setQ] = useState("");
	return (
		<AppShell status={status}>
			<section className="flex flex-col gap-1">
				<h1 className="font-display text-4xl font-bold tracking-tight uppercase">
					{app.displayName}
				</h1>
				<p className="text-muted-foreground">{t("home.lead")}</p>
			</section>
			<TypeSearch
				country={country}
				q={q}
				realtime={status.realtime}
				onCountry={setCountry}
				onQ={setQ}
			/>
			<Link
				to="/sources"
				className="self-start text-sm font-medium underline underline-offset-4"
			>
				{t("home.sources")}
			</Link>
		</AppShell>
	);
}
