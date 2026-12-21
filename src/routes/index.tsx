import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useRealtimeInvalidation } from "@viktorbarzin/realtime/react";
import { useState } from "react";

import { app } from "#/app.config";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { typeKeys } from "#/lib/query-keys";
import { getAccessStatus, type PageAccess } from "#/server/access.functions";
import { searchTypes } from "#/server/prices.functions";

/**
 * The home page. Signed-out visitors see a landing page with a sign-in link
 * (the link comes from the auth object: the app's own on Authentik, the
 * edge's on Cloud), so a public App answers / with 200. People waiting for
 * approval go to /pending, members search the Product types.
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
		<TypeSearch status={status} />
	) : (
		<Landing signInUrl={status.signInUrl} />
	);
}

function Landing({ signInUrl }: { signInUrl: string }) {
	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-6">
			<h1 className="text-2xl font-semibold">{app.displayName}</h1>
			<p className="text-muted-foreground">Sign in to use {app.displayName}.</p>
			<Button asChild className="self-start">
				<a href={signInUrl}>Sign in</a>
			</Button>
		</main>
	);
}

const COUNTRIES = [
	{ code: "GB", label: "UK" },
	{ code: "BG", label: "Bulgaria" },
] as const;

function TypeSearch({ status }: { status: PageAccess }) {
	const queryClient = useQueryClient();
	const [country, setCountry] = useState<"GB" | "BG">("GB");
	const [q, setQ] = useState("");
	// Collection runs and type changes arrive over SSE (shared data, topic
	// null); when the connection budget keeps realtime off, the list
	// refetches every app.pollMs instead.
	useRealtimeInvalidation({ queryClient, enabled: status.realtime });
	const types = useQuery({
		queryKey: typeKeys.search(country, q.trim()),
		queryFn: () => searchTypes({ data: { country, q: q.trim() } }),
		refetchInterval: status.realtime ? false : app.pollMs,
	});

	return (
		<main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 p-6">
			<header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
				<h1 className="text-2xl font-semibold">{app.displayName}</h1>
				<span className="flex min-w-0 items-baseline gap-3 text-sm text-muted-foreground">
					<span className="break-all" data-testid="username">
						{status.username}
					</span>
					{status.signOutUrl ? (
						<a className="underline" href={status.signOutUrl}>
							Sign out
						</a>
					) : null}
				</span>
			</header>
			<fieldset className="flex gap-2">
				<legend className="sr-only">Country</legend>
				{COUNTRIES.map((c) => (
					<Button
						key={c.code}
						type="button"
						variant={country === c.code ? "default" : "outline"}
						aria-pressed={country === c.code}
						onClick={() => setCountry(c.code)}
					>
						{c.label}
					</Button>
				))}
			</fieldset>
			<Input
				aria-label="Search Product types"
				placeholder="Search Product types"
				value={q}
				maxLength={100}
				onChange={(event) => setQ(event.target.value)}
			/>
			<section data-testid="type-search" aria-busy={types.isPending}>
				{types.isPending ? (
					<p className="text-muted-foreground">Loading...</p>
				) : types.isError ? (
					<p role="alert">Could not load Product types.</p>
				) : types.data.length === 0 ? (
					<p className="text-muted-foreground" data-testid="no-types">
						No Product types match.
					</p>
				) : (
					<ul className="flex flex-col gap-2">
						{types.data.map((type) => (
							<li key={type.id} data-testid="type-result">
								<a
									className="block rounded-md border p-3 hover:bg-muted"
									href={`/types/${type.id}`}
								>
									{type.name}
								</a>
							</li>
						))}
					</ul>
				)}
			</section>
			{status.admin ? (
				<a className="text-sm underline" href="/admin">
					Admin
				</a>
			) : null}
		</main>
	);
}
