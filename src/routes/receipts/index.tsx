import { infiniteQueryOptions, useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { CSSProperties } from "react";

import { app } from "#/app.config";
import { AppShell } from "#/components/app-shell";
import {
	amount,
	receiptCountry,
	StatusChip,
} from "#/components/receipts/receipt-bits";
import { Button } from "#/components/ui/button";
import { shortDateTime } from "#/lib/format";
import { useLanguage } from "#/lib/i18n";
import { memberAccess } from "#/lib/page-access";
import { receiptKeys } from "#/lib/query-keys";
import { listReceipts } from "#/server/receipts.functions";

function receiptsQuery() {
	return infiniteQueryOptions({
		queryKey: receiptKeys.list(),
		queryFn: ({ pageParam }) =>
			listReceipts({ data: pageParam ? { cursor: pageParam } : {} }),
		initialPageParam: "",
		getNextPageParam: (last) => last.nextCursor ?? undefined,
	});
}

/**
 * The Shopper's own Receipts, newest first (contracts/ui.md `/receipts`):
 * date, Store, total, status, and a "check total" flag when the lines miss
 * the printed total (receipt.total-check).
 */
export const Route = createFileRoute("/receipts/")({
	loader: async ({ context, location }) => {
		const status = await memberAccess(location.href);
		await context.queryClient.ensureInfiniteQueryData(receiptsQuery());
		return { status };
	},
	component: ReceiptsPage,
});

function ReceiptsPage() {
	const { status } = Route.useLoaderData();
	const { language, t } = useLanguage();
	const receipts = useInfiniteQuery({
		...receiptsQuery(),
		refetchInterval: status.realtime ? false : app.pollMs,
	});
	const rows = receipts.data?.pages.flatMap((p) => p.receipts) ?? [];

	return (
		<AppShell status={status}>
			<header className="flex flex-col gap-3">
				<h1 className="font-display text-3xl font-bold tracking-tight uppercase">
					{t("receipts.title")}
				</h1>
				<p className="text-sm text-muted-foreground">{t("receipts.lead")}</p>
				<Button
					asChild
					size="lg"
					className="h-12 self-stretch text-base sm:self-start"
				>
					<Link to="/receipts/new" search={{}}>
						<svg
							aria-hidden="true"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinejoin="round"
						>
							<path d="M3 8a2 2 0 0 1 2-2h2l1.5-2h7L17 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
							<circle cx="12" cy="13" r="3.5" />
						</svg>
						{t("receipts.add")}
					</Link>
				</Button>
			</header>
			{rows.length === 0 ? (
				<p
					data-testid="no-receipts"
					className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground"
				>
					{t("receipts.none")}
				</p>
			) : (
				<ul
					data-testid="receipt-list"
					className="flex flex-col divide-y divide-dashed rounded-lg border bg-paper"
				>
					{rows.map((r, i) => {
						const country = receiptCountry(r.currency);
						const flag =
							r.totalDifferenceMinor !== null && r.totalDifferenceMinor !== 0;
						return (
							<li
								key={r.id}
								className="rise"
								style={{ "--i": Math.min(i, 10) } as CSSProperties}
							>
								<Link
									to="/receipts/$receiptId"
									params={{ receiptId: r.id }}
									data-testid="receipt-row"
									className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-muted/50"
								>
									<div className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="truncate font-medium">
											{r.storeName ?? r.chainName ?? t("receipts.noStore")}
										</span>
										<span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
											<span>
												{r.purchasedAt
													? shortDateTime(r.purchasedAt, country, language)
													: t("receipts.noDate")}
											</span>
											{flag ? (
												<span
													data-testid="check-total"
													className="rounded-sm bg-promo px-1 font-semibold text-white"
												>
													{t("receipts.checkTotal")}
												</span>
											) : null}
										</span>
									</div>
									<div className="flex shrink-0 flex-col items-end gap-1">
										<span className="figures text-base font-semibold">
											{r.totalMinor === null
												? "-"
												: amount(r.totalMinor, country, language)}
										</span>
										<StatusChip status={r.status} />
									</div>
								</Link>
							</li>
						);
					})}
				</ul>
			)}
			{receipts.hasNextPage ? (
				<Button
					variant="outline"
					className="self-center"
					disabled={receipts.isFetchingNextPage}
					onClick={() => void receipts.fetchNextPage()}
				>
					{t("receipts.more")}
				</Button>
			) : null}
		</AppShell>
	);
}
