import { queryOptions } from "@tanstack/react-query";

import { receiptKeys } from "#/lib/query-keys";
import { getReceipt, listChains } from "#/server/receipts.functions";

export function receiptQuery(receiptId: string) {
	return queryOptions({
		queryKey: receiptKeys.detail(receiptId),
		queryFn: () => getReceipt({ data: { receiptId } }),
	});
}

export function chainsQuery() {
	return queryOptions({
		queryKey: receiptKeys.chains(),
		queryFn: () => listChains(),
		staleTime: 300_000,
	});
}

export const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
