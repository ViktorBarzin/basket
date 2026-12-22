import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { typeName, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { categoryKeys } from "#/lib/query-keys";
import {
	listCategories,
	moveTypeCategory,
} from "#/server/categories.functions";

function categoriesQuery() {
	return queryOptions({
		queryKey: categoryKeys.list(),
		queryFn: () => listCategories(),
	});
}

/**
 * Categories (category.every-type-has-one): each Category with its Product
 * types, and a "Move to" select per type. Categories are shared, so a move
 * reaches every open tab (topic null) and the Price index regroups.
 */
export const Route = createFileRoute("/categories")({
	loader: async ({ context, location }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureQueryData(categoriesQuery());
		return { status };
	},
	component: CategoriesPage,
});

function CategoriesPage() {
	const { status } = Route.useLoaderData();
	const { language, t } = useLanguage();
	const queryClient = useQueryClient();
	const categories = useQuery({
		...categoriesQuery(),
		refetchInterval: status.realtime ? false : app.pollMs,
	});
	const move = useMutation({
		mutationFn: (input: { typeId: string; category: string }) =>
			moveTypeCategory({ data: input }),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: categoryKeys.all }),
	});
	const name = (c: { nameEn: string; nameBg: string }) =>
		language === "bg" ? c.nameBg : c.nameEn;

	return (
		<AppShell status={status}>
			<header className="flex flex-col gap-2">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("categories.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("categories.lead")}</p>
			</header>
			{move.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{move.error.message}
				</p>
			) : null}
			<nav className="flex flex-wrap gap-1.5 text-sm">
				{categories.data?.map((c) => (
					<a
						key={c.slug}
						href={`#category-${c.slug}`}
						className="rounded-full border bg-paper px-2.5 py-1 hover:border-foreground"
					>
						{name(c)}{" "}
						<span className="figures text-xs text-muted-foreground">
							{c.types.length}
						</span>
					</a>
				))}
			</nav>
			{categories.data?.map((c) => (
				<section
					key={c.slug}
					id={`category-${c.slug}`}
					data-testid="category-row"
					data-category={c.slug}
					className="flex scroll-mt-28 flex-col gap-2"
				>
					<h2 className="font-display text-xl font-bold uppercase">
						{name(c)}
					</h2>
					{c.types.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							{t("categories.empty")}
						</p>
					) : (
						<ul className="flex flex-col divide-y divide-dashed rounded-lg border bg-paper">
							{c.types.map((type) => (
								<li
									key={type.id}
									id={`type-${type.id}`}
									data-testid="category-type"
									data-type={type.slug}
									className="flex scroll-mt-28 flex-wrap items-center justify-between gap-2 px-3.5 py-2 target:bg-tag/30"
								>
									<Link
										to="/types/$typeId"
										params={{ typeId: type.id }}
										className="min-w-0 text-sm font-medium underline-offset-2 hover:underline"
									>
										{typeName(type, language)}
									</Link>
									<label className="flex items-center gap-1.5 text-xs text-muted-foreground">
										{t("categories.moveTo")}
										<select
											data-testid="move-category"
											value={c.slug}
											disabled={move.isPending}
											onChange={(e) =>
												move.mutate({
													typeId: type.id,
													category: e.target.value,
												})
											}
											className="h-8 rounded-md border-2 border-foreground/70 bg-background px-1.5 text-sm text-foreground"
										>
											{categories.data?.map((o) => (
												<option key={o.slug} value={o.slug}>
													{name(o)}
												</option>
											))}
										</select>
									</label>
								</li>
							))}
						</ul>
					)}
				</section>
			))}
		</AppShell>
	);
}
