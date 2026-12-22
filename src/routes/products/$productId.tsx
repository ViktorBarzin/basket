import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import { KindChip, kindLabel } from "#/components/price-bits";
import { ProductPhoto } from "#/components/product-photo";
import {
	asCountry,
	type CountryCode,
	money,
	shortDate,
	sizeText,
	unitPrice,
} from "#/lib/format";
import { type Translate, typeName, useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { priceKeys, typeKeys } from "#/lib/query-keys";
import type { SizeUnit } from "#/lib/units";
import {
	getProduct,
	moveProductType,
	searchTypes,
} from "#/server/prices.functions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function productQuery(productId: string) {
	return queryOptions({
		queryKey: priceKeys.product(productId),
		queryFn: () => getProduct({ data: { productId } }),
	});
}

/**
 * One Product: name, code, Chain, size, Product type and its price history
 * (price.history-kept), newest first, and "Move to another type"
 * (type.shopper-corrects).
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
					<header className="flex items-center gap-4">
						<ProductPhoto
							src={data.product.imageUrl}
							label={
								data.type ? typeName(data.type, language) : data.product.name
							}
							size="xl"
							className="shadow-[3px_3px_0_var(--border)]"
						/>
						<div className="flex min-w-0 flex-col gap-1">
							<p className="font-display text-sm font-bold tracking-wide text-muted-foreground uppercase">
								{data.chain.name}
							</p>
							<h1
								data-testid="product-title"
								className="font-display text-3xl leading-tight font-bold tracking-tight break-words"
							>
								{data.product.name}
							</h1>
						</div>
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
					<MoveType
						productId={data.product.id}
						currentTypeId={data.type?.id ?? null}
						country={asCountry(data.chain.country)}
						realtime={status.realtime}
						t={t}
					/>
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

const UNITS: readonly SizeUnit[] = ["g", "ml", "piece"];

type MoveInput =
	| { productId: string; toTypeId: string }
	| {
			productId: string;
			newType: {
				nameEn: string;
				nameBg: string;
				unit: SizeUnit;
				bandMin: number;
				bandMax: number;
			};
	  };

/**
 * type.shopper-corrects: find a Product type and move the Product there, or
 * make a new type for it. The move is for every Shopper, so the server
 * publishes it to every open tab.
 */
function MoveType({
	productId,
	currentTypeId,
	country,
	realtime,
	t,
}: {
	productId: string;
	currentTypeId: string | null;
	country: CountryCode;
	realtime: boolean;
	t: Translate;
}) {
	const { language } = useLanguage();
	const queryClient = useQueryClient();
	const [q, setQ] = useState("");
	const query = q.trim();
	const types = useQuery({
		queryKey: typeKeys.search(country, query),
		queryFn: () => searchTypes({ data: { country, q: query } }),
		enabled: query.length >= 2,
		refetchInterval: realtime ? false : app.pollMs,
	});
	const move = useMutation({
		mutationFn: (input: MoveInput) => moveProductType({ data: input }),
		onSuccess: () => setQ(""),
		onSettled: () =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: priceKeys.all }),
				queryClient.invalidateQueries({ queryKey: typeKeys.all }),
			]),
	});
	const options = (types.data ?? []).filter((o) => o.id !== currentTypeId);

	const createType = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const unit = UNITS.find((u) => u === form.get("unit")) ?? "g";
		move.mutate({
			productId,
			newType: {
				nameEn: String(form.get("nameEn") ?? ""),
				nameBg: String(form.get("nameBg") ?? ""),
				unit,
				bandMin: Number(form.get("bandMin")),
				bandMax: Number(form.get("bandMax")),
			},
		});
	};

	const field =
		"h-10 rounded-md border-2 border-foreground/70 bg-background px-2 text-sm";
	return (
		<section
			data-testid="move-type"
			className="flex flex-col gap-2 rounded-lg border bg-paper p-4"
		>
			<h2 className="font-display text-lg font-bold tracking-wide uppercase">
				{t("move.title")}
			</h2>
			<p className="text-sm text-muted-foreground">{t("move.lead")}</p>
			{move.isError ? (
				<p role="alert" className="text-sm text-destructive">
					{move.error.message}
				</p>
			) : null}
			<label className="flex flex-col gap-1 text-sm">
				<span className="font-medium">{t("move.search")}</span>
				<input
					type="search"
					value={q}
					onChange={(e) => setQ(e.target.value)}
					className={field}
				/>
			</label>
			{query.length >= 2 && types.isSuccess && options.length === 0 ? (
				<p className="text-sm text-muted-foreground">{t("move.none")}</p>
			) : null}
			{query.length >= 2 && options.length > 0 ? (
				<ul className="flex flex-col divide-y divide-dashed rounded-md border">
					{options.slice(0, 8).map((o) => (
						<li
							key={o.id}
							data-testid="move-type-option"
							className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
						>
							<span>{typeName(o, language)}</span>
							<button
								type="button"
								disabled={move.isPending}
								onClick={() => move.mutate({ productId, toTypeId: o.id })}
								className="rounded-md border-2 border-foreground px-2.5 py-1 font-medium hover:bg-foreground hover:text-background disabled:opacity-50"
							>
								{t("move.here")}
							</button>
						</li>
					))}
				</ul>
			) : null}
			<details className="text-sm">
				<summary className="cursor-pointer text-muted-foreground">
					{t("move.new")}
				</summary>
				<form
					data-testid="move-type-new"
					onSubmit={createType}
					className="mt-2 grid gap-2 sm:grid-cols-2"
				>
					<label className="flex flex-col gap-1">
						{t("move.nameEn")}
						<input name="nameEn" required maxLength={120} className={field} />
					</label>
					<label className="flex flex-col gap-1">
						{t("move.nameBg")}
						<input name="nameBg" required maxLength={120} className={field} />
					</label>
					<label className="flex flex-col gap-1">
						{t("move.unit")}
						<select name="unit" className={field} defaultValue="g">
							<option value="g">{t("move.unitG")}</option>
							<option value="ml">{t("move.unitMl")}</option>
							<option value="piece">{t("move.unitPiece")}</option>
						</select>
					</label>
					<div className="grid grid-cols-2 gap-2">
						<label className="flex flex-col gap-1">
							{t("move.bandMin")}
							<input
								name="bandMin"
								type="number"
								min="0.001"
								step="any"
								required
								className={field}
							/>
						</label>
						<label className="flex flex-col gap-1">
							{t("move.bandMax")}
							<input
								name="bandMax"
								type="number"
								min="0.001"
								step="any"
								required
								className={field}
							/>
						</label>
					</div>
					<button
						type="submit"
						disabled={move.isPending}
						className="self-start rounded-md border-2 border-foreground px-3 py-1.5 font-medium hover:bg-foreground hover:text-background disabled:opacity-50"
					>
						{t("move.create")}
					</button>
				</form>
			</details>
		</section>
	);
}
