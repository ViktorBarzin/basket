/**
 * TanStack Query keys, in one place. Biome has no TanStack Query lint, so a
 * typo'd key would silently never invalidate; build every key here.
 *
 * Prices, Product types and Sources are shared data: their writes publish
 * these keys to topic `null`, which reaches every open tab.
 */
export const typeKeys = {
	all: ["types"] as const,
	search: (country: string, q: string) =>
		[...typeKeys.all, "search", country, q] as const,
	detail: (typeId: string) => [...typeKeys.all, "detail", typeId] as const,
};

export const priceKeys = {
	all: ["prices"] as const,
	comparison: (typeId: string, country: string, storeId?: string) =>
		[...priceKeys.all, "comparison", typeId, country, storeId ?? null] as const,
	product: (productId: string) =>
		[...priceKeys.all, "product", productId] as const,
};

export const sourceKeys = {
	all: ["sources"] as const,
	list: (country?: string) =>
		[...sourceKeys.all, "list", country ?? null] as const,
};
