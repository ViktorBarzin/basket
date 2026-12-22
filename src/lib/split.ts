/**
 * The Split (specs/003-split, research R2 and R3): each Due list item goes
 * to one of My stores, using at most N Stores, for the lowest total. Pure,
 * with no server imports, so the hand-worked lists in `split-cases/` test
 * it without a database.
 *
 * The search is exhaustive per size: for one Store, the Store that prices
 * the most items, then the lowest total; then, while fewer than N Stores
 * are used, every set of one more Store that prices at least the same
 * items, taking the set that saves the most on those items. A set is taken
 * only when its saving reaches the Minimum saving (split.min-saving-gate);
 * otherwise the Split says what it would have saved
 * (split.reports-skipped-saving), and which items only it would price and
 * what they cost there (split.reports-skipped-items). The saving is over
 * the items the Split already prices, so extra items alone never pass.
 */

export type SplitCountry = "GB" | "BG";
export type SplitPriceKind = "shelf" | "promo" | "card";
export type NoOfferReason =
	| "no_fresh_price"
	| "pinned_brand_not_sold"
	| "no_size";
export type UnpricedReason =
	| NoOfferReason
	/** Only the Store the Minimum saving kept out prices it. */
	| "only_at_skipped_store"
	/** Only a Store the Split does not use prices it, with N reached. */
	| "only_at_unused_store";

/** What one Due list item costs at one of My stores (research R1). */
export interface Offer {
	productTypeId: string;
	storeId: string;
	productId: string;
	productName: string;
	/** The pack bought, such as "2,272 ml" or "4 x 250 g". */
	sizeLabel: string;
	/** Packs on the Due list. */
	quantity: number;
	kind: SplitPriceKind;
	/** The pack's price times the quantity. */
	costMinor: number;
	/** An Online price (split.shows-sources). */
	online: boolean;
	/** A gov-file Promo price, which may need a card. */
	mayIncludeCard: boolean;
}

/** Why one Store has no offer for one item. */
export interface NoOffer {
	productTypeId: string;
	storeId: string;
	reason: NoOfferReason;
}

export type SplitItem = Omit<Offer, "storeId">;

export interface SplitStore {
	storeId: string;
	name: string;
	totalMinor: number;
	items: SplitItem[];
}

export interface Split {
	country: SplitCountry;
	tripDate: string;
	maxStores: number;
	minSavingMinor: number;
	stores: SplitStore[];
	totalMinor: number;
	/** The Store that prices the most items, then is cheapest; null with fewer than two of My stores or nothing priced. */
	cheapestSingle: {
		storeId: string;
		totalMinor: number;
		/** Items it prices; fewer than the Split's when it lacks some. */
		itemsCompared: number;
	} | null;
	/** Cheapest single Store minus the Split, over the items it prices; null with `cheapestSingle`. */
	savingMinor: number | null;
	/** The Store the Minimum saving kept out, and what it would have saved. */
	skipped: {
		storeId: string;
		savingMinor: number;
		/** Items only that set of Stores prices (split.reports-skipped-items). */
		onlyPrices: string[];
		/** What `onlyPrices` would cost there; apart from `savingMinor`. */
		onlyPricesMinor: number;
	} | null;
	unpriced: {
		productTypeId: string;
		reason: UnpricedReason;
		storeId?: string;
	}[];
}

export interface SplitInput {
	country: SplitCountry;
	tripDate: string;
	maxStores: number;
	minSavingMinor: number;
	/** My stores in the Trip's Country, in the order the Shopper added them. */
	stores: { storeId: string; name: string }[];
	/** The Due list's Product type ids, in list order. */
	items: string[];
	offers: Offer[];
	noOffers: NoOffer[];
}

function toItem(offer: Offer): SplitItem {
	return {
		productTypeId: offer.productTypeId,
		productId: offer.productId,
		productName: offer.productName,
		sizeLabel: offer.sizeLabel,
		quantity: offer.quantity,
		kind: offer.kind,
		costMinor: offer.costMinor,
		online: offer.online,
		mayIncludeCard: offer.mayIncludeCard,
	};
}

/** No offer, in the cost table. */
const NONE = Number.POSITIVE_INFINITY;

/** The cheapest cost per item within a set of Stores (by index). */
function bestWithin(cost: number[][], set: readonly number[]): number[] {
	return cost.map((row) => {
		let best = NONE;
		for (const s of set) {
			const c = row[s] ?? NONE;
			if (c < best) best = c;
		}
		return best;
	});
}

function sumOver(best: readonly number[], items: readonly number[]): number {
	let total = 0;
	for (const i of items) total += best[i] ?? 0;
	return total;
}

function coveredBy(best: readonly number[]): number[] {
	const out: number[] = [];
	best.forEach((c, i) => {
		if (c < NONE) out.push(i);
	});
	return out;
}

/** Every set of `k` indices below `n`, in lexicographic order. */
function* combinations(n: number, k: number): Generator<number[]> {
	const pick = Array.from({ length: k }, (_, i) => i);
	if (k > n || k <= 0) return;
	while (true) {
		yield pick.slice();
		let i = k - 1;
		while (i >= 0 && pick[i] === n - k + i) i -= 1;
		if (i < 0) return;
		pick[i] = (pick[i] ?? 0) + 1;
		for (let j = i + 1; j < k; j += 1) pick[j] = (pick[j - 1] ?? 0) + 1;
	}
}

/**
 * Each covered item's Store within `set` (split.fewer-stores-on-tie): the
 * cheapest; on a tie, the Store with the most items so far, then the first
 * in My stores. Items with one cheapest Store are placed first.
 */
function assign(cost: number[][], set: readonly number[]): Map<number, number> {
	const best = bestWithin(cost, set);
	const owner = new Map<number, number>();
	const count = new Map<number, number>(set.map((s) => [s, 0]));
	const ties: Array<{ item: number; stores: number[] }> = [];
	best.forEach((c, item) => {
		if (c === NONE) return;
		const stores = set.filter((s) => cost[item]?.[s] === c);
		const [only] = stores;
		if (stores.length === 1 && only !== undefined) {
			owner.set(item, only);
			count.set(only, (count.get(only) ?? 0) + 1);
		} else ties.push({ item, stores });
	});
	for (const { item, stores } of ties) {
		let pick = stores[0] ?? 0;
		for (const s of stores)
			if ((count.get(s) ?? 0) > (count.get(pick) ?? 0)) pick = s;
		owner.set(item, pick);
		count.set(pick, (count.get(pick) ?? 0) + 1);
	}
	return owner;
}

/** The reason an item no Store in the Split prices, from every Store's NoOffer. */
function noOfferReason(reasons: readonly NoOfferReason[]): NoOfferReason {
	if (reasons.includes("no_size")) return "no_size";
	if (reasons.length > 0 && reasons.every((r) => r === "pinned_brand_not_sold"))
		return "pinned_brand_not_sold";
	return "no_fresh_price";
}

export function split(input: SplitInput): Split {
	const stores = input.stores.filter(
		(s, i) => input.stores.findIndex((o) => o.storeId === s.storeId) === i,
	);
	const items = [...new Set(input.items)];
	const storeIndex = new Map(stores.map((s, i) => [s.storeId, i]));
	const itemIndex = new Map(items.map((id, i) => [id, i]));

	// The cheapest offer per item and Store; costs in a table for the search.
	const offerAt = new Map<string, Offer>();
	const cost: number[][] = items.map(() => stores.map(() => NONE));
	for (const offer of input.offers) {
		const i = itemIndex.get(offer.productTypeId);
		const s = storeIndex.get(offer.storeId);
		if (i === undefined || s === undefined) continue;
		const row = cost[i];
		if (!row || offer.costMinor >= (row[s] ?? NONE)) continue;
		row[s] = offer.costMinor;
		offerAt.set(`${i}|${s}`, offer);
	}

	const base = {
		country: input.country,
		tripDate: input.tripDate,
		maxStores: input.maxStores,
		minSavingMinor: input.minSavingMinor,
	};

	// One Store: the most items priced, then the lowest total, then first added.
	let current: number[] = [];
	let currentBest: number[] = items.map(() => NONE);
	let currentCovered: number[] = [];
	for (let s = 0; s < stores.length; s += 1) {
		const best = bestWithin(cost, [s]);
		const covered = coveredBy(best);
		if (covered.length === 0) continue;
		const better =
			current.length === 0 ||
			covered.length > currentCovered.length ||
			(covered.length === currentCovered.length &&
				sumOver(best, covered) < sumOver(currentBest, currentCovered));
		if (better) {
			current = [s];
			currentBest = best;
			currentCovered = covered;
		}
	}
	const single =
		current.length === 1
			? {
					index: current[0] ?? 0,
					covered: currentCovered,
					best: currentBest,
				}
			: null;

	// Bigger sets, one Store at a time, through the Minimum saving gate.
	const limit = Math.min(input.maxStores, stores.length);
	let skipped: Split["skipped"] = null;
	let skippedCovered = new Set<number>();
	while (current.length > 0 && current.length < limit) {
		const currentTotal = sumOver(currentBest, currentCovered);
		let pick: {
			set: number[];
			best: number[];
			covered: number[];
			saving: number;
			total: number;
		} | null = null;
		for (const set of combinations(stores.length, current.length + 1)) {
			const best = bestWithin(cost, set);
			if (currentCovered.some((i) => (best[i] ?? NONE) === NONE)) continue;
			const saving = currentTotal - sumOver(best, currentCovered);
			const covered = coveredBy(best);
			const total = sumOver(best, covered);
			const better =
				pick === null ||
				saving > pick.saving ||
				(saving === pick.saving &&
					(covered.length > pick.covered.length ||
						(covered.length === pick.covered.length && total < pick.total)));
			if (better) pick = { set, best, covered, saving, total };
		}
		if (!pick) break;
		const gains =
			pick.saving > 0 || pick.covered.length > currentCovered.length;
		if (!gains) break;
		if (pick.saving >= input.minSavingMinor) {
			current = pick.set;
			currentBest = pick.best;
			currentCovered = pick.covered;
			continue;
		}
		const was = new Set(current);
		const owners = assign(cost, pick.set);
		const added = pick.set.filter((s) => !was.has(s));
		const wins = (s: number) =>
			[...owners.values()].filter((o) => o === s).length;
		let addedStore = added[0] ?? 0;
		for (const s of added) if (wins(s) > wins(addedStore)) addedStore = s;
		const before = new Set(currentCovered);
		const extra = pick.covered.filter((i) => !before.has(i));
		skippedCovered = new Set(extra);
		skipped = {
			storeId: stores[addedStore]?.storeId ?? "",
			savingMinor: pick.saving,
			onlyPrices: extra.map((i) => items[i] ?? ""),
			onlyPricesMinor: sumOver(pick.best, extra),
		};
		break;
	}

	// Assign items, drop Stores left with none.
	const owners = assign(cost, current);
	const splitStores: SplitStore[] = [];
	for (const s of current.slice().sort((a, b) => a - b)) {
		const mine = [...owners.entries()]
			.filter(([, o]) => o === s)
			.map(([i]) => i)
			.sort((a, b) => a - b);
		if (mine.length === 0) continue;
		const splitItems: SplitItem[] = [];
		for (const i of mine) {
			const offer = offerAt.get(`${i}|${s}`);
			if (offer) splitItems.push(toItem(offer));
		}
		splitStores.push({
			storeId: stores[s]?.storeId ?? "",
			name: stores[s]?.name ?? "",
			totalMinor: splitItems.reduce((sum, it) => sum + it.costMinor, 0),
			items: splitItems,
		});
	}
	const totalMinor = splitStores.reduce((sum, st) => sum + st.totalMinor, 0);

	// Items no Store in the Split prices, with the reason.
	const covered = new Set(currentCovered);
	const unpriced: Split["unpriced"] = [];
	items.forEach((id, i) => {
		if (covered.has(i)) return;
		if (skipped && skippedCovered.has(i)) {
			unpriced.push({
				productTypeId: id,
				reason: "only_at_skipped_store",
				storeId: skipped.storeId,
			});
			return;
		}
		const row = cost[i] ?? [];
		let elsewhere = -1;
		row.forEach((c, s) => {
			if (c < NONE && (elsewhere < 0 || c < (row[elsewhere] ?? NONE)))
				elsewhere = s;
		});
		if (elsewhere >= 0) {
			unpriced.push({
				productTypeId: id,
				reason: "only_at_unused_store",
				storeId: stores[elsewhere]?.storeId ?? "",
			});
			return;
		}
		const reasons = input.noOffers
			.filter((n) => n.productTypeId === id && storeIndex.has(n.storeId))
			.map((n) => n.reason);
		unpriced.push({ productTypeId: id, reason: noOfferReason(reasons) });
	});

	// The cheapest single Store, over the items it prices (research R3).
	let cheapestSingle: Split["cheapestSingle"] = null;
	let savingMinor: number | null = null;
	if (single && stores.length > 1) {
		const splitCost = new Map<number, number>();
		for (const [i, s] of owners) splitCost.set(i, cost[i]?.[s] ?? 0);
		const singleTotal = sumOver(single.best, single.covered);
		const splitOverSame = single.covered.reduce(
			(sum, i) => sum + (splitCost.get(i) ?? 0),
			0,
		);
		cheapestSingle = {
			storeId: stores[single.index]?.storeId ?? "",
			totalMinor: singleTotal,
			itemsCompared: single.covered.length,
		};
		savingMinor = singleTotal - splitOverSame;
	}

	return {
		...base,
		stores: splitStores,
		totalMinor,
		cheapestSingle,
		savingMinor,
		skipped,
		unpriced,
	};
}
