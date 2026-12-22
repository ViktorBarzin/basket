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

/**
 * Explore (004). A View's key sits under `priceKeys.all`, so every Price
 * write 001 publishes also refreshes open Explore views and the index grid.
 */
export const exploreKeys = {
	all: [...priceKeys.all, "explore"] as const,
	/** `view` is the normalised View. */
	view: (view: unknown) => [...exploreKeys.all, view] as const,
	catalog: (country?: string) =>
		[...priceKeys.all, "catalog", country ?? null] as const,
	search: (q: string, country?: string) =>
		[...priceKeys.all, "search", q, country ?? null] as const,
	typeHistory: (typeId: string, country: string, days: number) =>
		[...priceKeys.all, "type-history", typeId, country, days] as const,
	stores: (country: string) => [...exploreKeys.all, "stores", country] as const,
};

export const indexKeys = {
	all: [...priceKeys.all, "index"] as const,
	/** An index View: a refresh or a Category move invalidates `indexKeys.all`. */
	view: (view: unknown) => [...indexKeys.all, view] as const,
};

/** Categories are shared: a move publishes these to topic `null`. */
export const categoryKeys = {
	all: ["categories"] as const,
	list: () => [...categoryKeys.all, "list"] as const,
};

/** A Shopper's agent links: published to the owner's own topic. */
export const agentKeys = {
	all: ["agents"] as const,
	links: () => [...agentKeys.all, "links"] as const,
};

/** A Shopper's Receipts (002): published to the owner's own topic. */
export const receiptKeys = {
	all: ["receipts"] as const,
	list: () => [...receiptKeys.all, "list"] as const,
	detail: (receiptId: string) =>
		[...receiptKeys.all, "detail", receiptId] as const,
	/** The Chains the "add Store" form offers. */
	chains: () => [...receiptKeys.all, "chains"] as const,
};

/** A Shopper's Due list and Trips (002): published to the owner's own topic. */
export const dueKeys = {
	all: ["due"] as const,
	list: (country?: string) =>
		[...dueKeys.all, "list", country ?? null] as const,
};

/** A Shopper's settings (002, 003): published to the owner's own topic. */
export const settingsKeys = {
	all: ["settings"] as const,
	detail: () => [...settingsKeys.all, "detail"] as const,
};

/** A Shopper's My stores, Loyalty cards and Split settings (003): the owner's own topic. */
export const storeKeys = {
	all: ["stores"] as const,
	mine: (country: string) => [...storeKeys.all, "mine", country] as const,
	search: (country: string, filter: unknown) =>
		[...storeKeys.all, "search", country, filter] as const,
	settlements: (country: string) =>
		[...storeKeys.all, "settlements", country] as const,
};

/**
 * A Shopper's Splits (003): the owner's own topic. Under `dueKeys.all`, so
 * every Due list write also refreshes an open Split.
 */
export const splitKeys = {
	all: [...dueKeys.all, "split"] as const,
	trip: (tripId: string) => [...splitKeys.all, "trip", tripId] as const,
};

/** A Shopper's Pinned brands (003): the owner's own topic, with `dueKeys`. */
export const pinKeys = {
	all: [...dueKeys.all, "pins"] as const,
	brands: (typeId: string, country: string) =>
		[...pinKeys.all, "brands", typeId, country] as const,
};
