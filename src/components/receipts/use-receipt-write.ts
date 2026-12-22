import { useMutation, useQueryClient } from "@tanstack/react-query";

import { receiptKeys } from "#/lib/query-keys";
import type { getReceipt } from "#/server/receipts.functions";

export type ReceiptView = Awaited<ReturnType<typeof getReceipt>>;
export type LineView = ReceiptView["lines"][number];

/**
 * One write to a Receipt: every line and Store function answers the whole
 * Receipt, which replaces the cached one; the list refetches for its flag.
 */
export function useReceiptWrite(receiptId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (write: () => Promise<ReceiptView>) => write(),
		onSuccess: (view) => {
			queryClient.setQueryData(receiptKeys.detail(receiptId), view);
			void queryClient.invalidateQueries({ queryKey: receiptKeys.list() });
		},
	});
}
