import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { KindChip, kindLabel } from "#/components/price-bits";
import { asCountry, money, shortDate, sizeText, unitPrice } from "#/lib/format";
import { typeName, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { priceKeys } from "#/lib/query-keys";
import { getProduct } from "#/server/prices.functions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function productQuery(productId: string) {
	return queryOptions({
		queryKey: priceKeys.product(productId),
		queryFn: () => getProduct({ data: { productId } }),
	});
}

/**
 * One Product: name, code, Chain, size, Product type and its price history
 * (price.history-kept), newest first.
 */
export const Route = createFileRoute("/products/$productId")({
	loader: async ({ context, params, location }) => {
		const status = await memberAccess(location.href);
		if (UUID.test(params.productId))
			await context.queryClient.ensureQueryData(productQuery(params.productId));
		return { status };
	},
	component: ProductPage,
});

function ProductPage() {
	const { status } = Route.useLoaderData();
	const { productId } = Route.useParams();
	const { language, t } = useLanguage();
	const valid = UUID.test(productId);
	const detail = useQuery({
		...productQuery(productId),
		enabled: valid,
		refetchInterval: status.realtime ? false : app.pollMs,
	});
	const data = detail.data;

	return (
		<AppShell status={status}>
			{!valid || (detail.isSuccess && data === null) ? (
				<p role="alert">{t("product.notFound")}</p>
			) : detail.isError ? (
				<p role="alert">{t("error.load")}</p>
			) : !data ? (
				<p className="text-muted-foreground">{t("search.loading")}</p>
			) : (
				<>
					{data.type ? (
						<Link
							to="/types/$typeId"
							params={{ typeId: data.type.id }}
							search={{ country: asCountry(data.chain.country) }}
							className="self-start text-sm text-muted-foreground hover:text-foreground"
						>
							&larr; {typeName(data.type, language)}
						</Link>
					) : null}
					<header className="flex flex-col gap-1">
						<p className="font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">
							{data.chain.name}
						</p>
						<h1
							data-testid="product-title"
							className="font-display text-3xl leading-tight font-bold tracking-tight"
						>
							{data.product.name}
						</h1>
					</header>
					<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-lg border bg-paper p-4 text-sm">
						<dt className="text-muted-foreground">{t("product.code")}</dt>
						<dd className="figures" data-testid="product-code">
							{data.product.code}
						</dd>
						{data.product.brand ? (
							<>
								<dt className="text-muted-foreground">{t("product.brand")}</dt>
								<dd>{data.product.brand}</dd>
							</>
						) : null}
						<dt className="text-muted-foreground">{t("product.size")}</dt>
						<dd className="figures">
							{sizeText(data.product.size, language) || t("product.noSize")}
						</dd>
						<dt className="text-muted-foreground">{t("product.type")}</dt>
						<dd data-testid="product-type">
							{data.type ? (
								<Link
									to="/types/$typeId"
									params={{ typeId: data.type.id }}
									search={{ country: asCountry(data.chain.country) }}
									className="underline underline-offset-2"
								>
									{typeName(data.type, language)}
								</Link>
							) : (
								t("product.noType")
							)}
							{data.product.typeSource === "shopper" ? (
								<span className="text-muted-foreground">
									{" "}
									({t("product.byShopper")})
								</span>
							) : null}
						</dd>
					</dl>
					<section className="flex flex-col gap-2">
						<h2 className="font-display text-lg font-bold tracking-wide uppercase">
							{t("product.history")}
						</h2>
						{data.history.length === 0 ? (
							<p className="text-muted-foreground">{t("product.noHistory")}</p>
						) : (
							<ol
								data-testid="price-history"
								className="flex flex-col divide-y divide-dashed rounded-lg border bg-paper"
							>
								{data.history.map((h) => {
									const country = asCountry(data.chain.country);
									return (
										<li
											key={h.priceId}
											data-testid="price-interval"
											className="flex items-start justify-between gap-3 p-3"
										>
											<div className="flex min-w-0 flex-col gap-1">
												<KindChip kind={h.kind}>
													{kindLabel(h.kind, data.chain.loyaltyCardName, t)}
												</KindChip>
												<p className="text-xs text-muted-foreground">
													<span className="figures">
														{shortDate(h.seenFrom, language)} &rarr;{" "}
														{h.seenTo
															? shortDate(h.seenTo, language)
															: t("product.open")}
													</span>
													{" · "}
													{h.source.slug}
													{h.store ? ` · ${h.store.name}` : ""}
												</p>
											</div>
											<div className="shrink-0 text-right">
												<p className="figures font-bold">
													{money(h.amountMinor, country, language)}
												</p>
												{data.product.size ? (
													<p className="figures text-xs text-muted-foreground">
														{unitPrice(
															h.unitPriceMinor,
															data.product.size.unit,
															country,
															language,
														)}
													</p>
												) : null}
											</div>
										</li>
									);
								})}
							</ol>
						)}
					</section>
				</>
			)}
		</AppShell>
	);
}
