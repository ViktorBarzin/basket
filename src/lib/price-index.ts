/**
 * The Price index arithmetic (specs/004-explore/research.md R2), pure so a
 * hand-worked example can check it. Input: each Chain's best unit price per
 * Product type (from `chain_type_best` or `type_best`); output: one cell per
 * Category and Chain with coverage, like-for-like total and rank.
 */

/** One Chain's best unit prices for one Product type on one day. */
export interface TypeBest {
	chain: string;
	category: string;
	type: string;
	/** Minor units per kg, L or piece: Shelf and Promo with no card. */
	unitNoCard: number | null;
	/** Every kind, Card and card-folded Promo included. */
	unitWithCard: number | null;
	/** The type's band midpoint in kg, L or pieces. */
	referenceQuantity: number;
}

export interface IndexOptions {
	/** "My cards": use Card prices for Chains whose card the Shopper holds. */
	cards: boolean;
	/** Chain keys whose Loyalty card the Shopper holds. */
	cardsHeld: ReadonlySet<string>;
	/** Least share of a Category's types a Chain prices to be ranked. */
	minCoverage: number;
	/** The Chains to show; all Chains with a value when absent. */
	chains?: readonly string[];
}

export interface IndexCell {
	category: string;
	chain: string;
	/** Coverage: the Category's types this Chain prices... */
	typesPriced: number;
	/** ...out of the Category's types any Chain prices. */
	typesInCategory: number;
	/** Its total counts in the comparison; rank stays null when it is the only such Chain. */
	ranked: boolean;
	/** The types every ranked Chain prices; the same for each Chain of the Category. */
	sharedTypes: number;
	/** Those shared types' slugs, sorted; empty when the Category has no ranking. */
	shared: string[];
	/** Sum over the shared types of unit price times reference quantity, rounded once. */
	totalMinor: number | null;
	/** Percent above the cheapest, one decimal; 0 for the cheapest. */
	vsCheapestPct: number | null;
	/** 1 = cheapest; ties share a rank. Null with fewer than 2 ranked Chains. */
	rank: number | null;
	cheapest: boolean;
	/** A Card or card-folded Promo price is in the total. */
	usesCardPrices: boolean;
}

/** Fewer shared types than this and the Category has no ranking (R2 step 5). */
export const MIN_SHARED_TYPES = 3;

/** The type's band midpoint in kg (g), L (ml) or pieces. */
export function referenceQuantity(
	unit: "g" | "ml" | "piece",
	bandMin: number,
	bandMax: number,
): number {
	const mid = (bandMin + bandMax) / 2;
	return unit === "piece" ? mid : mid / 1000;
}

interface Value {
	unit: number;
	usesCard: boolean;
}

/** The unit price a Chain's type counts at, under the card choice (index.cards-toggle). */
function countedValue(row: TypeBest, opts: IndexOptions): Value | null {
	const withCard = opts.cards && opts.cardsHeld.has(row.chain);
	if (withCard && row.unitWithCard !== null)
		return {
			unit: row.unitWithCard,
			usesCard: row.unitNoCard === null || row.unitWithCard < row.unitNoCard,
		};
	if (row.unitNoCard !== null) return { unit: row.unitNoCard, usesCard: false };
	return null;
}

/**
 * The ranked Chains and their shared types (R2 steps 4 and 5). While the
 * shared types are fewer than MIN_SHARED_TYPES, the lowest-coverage Chain
 * drops out, so one weak Chain cannot unrank the rest. Among Chains tied on
 * coverage, the one whose removal keeps the most shared types goes, then the
 * last by key.
 */
function sharedSet(
	eligible: readonly string[],
	types: readonly string[],
	coverage: (chain: string) => number,
	prices: (chain: string, type: string) => boolean,
): { rankable: string[]; shared: string[] } {
	const sharedBy = (chains: readonly string[]) =>
		types.filter((t) => chains.every((c) => prices(c, t)));
	let rankable = [...eligible];
	let shared = sharedBy(rankable);
	while (shared.length < MIN_SHARED_TYPES && rankable.length > 1) {
		const low = Math.min(...rankable.map(coverage));
		const options = rankable
			.filter((c) => coverage(c) === low)
			.map((drop) => {
				const rest = rankable.filter((c) => c !== drop);
				return { drop, rest, shared: sharedBy(rest) };
			})
			.sort(
				(a, b) =>
					b.shared.length - a.shared.length || b.drop.localeCompare(a.drop),
			);
		const best = options[0];
		if (!best) break;
		rankable = best.rest;
		shared = best.shared;
	}
	return { rankable, shared };
}

export function priceIndex(
	rows: readonly TypeBest[],
	opts: IndexOptions,
): IndexCell[] {
	// category -> chain -> type -> value
	const byCategory = new Map<string, Map<string, Map<string, Value>>>();
	const refQty = new Map<string, number>();
	const typesOf = new Map<string, Set<string>>();
	for (const row of rows) {
		const value = countedValue(row, opts);
		if (!value) continue;
		refQty.set(row.type, row.referenceQuantity);
		const chains = byCategory.get(row.category) ?? new Map();
		byCategory.set(row.category, chains);
		const types = chains.get(row.chain) ?? new Map<string, Value>();
		chains.set(row.chain, types);
		types.set(row.type, value);
		const all = typesOf.get(row.category) ?? new Set<string>();
		all.add(row.type);
		typesOf.set(row.category, all);
	}
	const shown = new Set(
		opts.chains ?? [
			...new Set([...byCategory.values()].flatMap((c) => [...c.keys()])),
		],
	);

	const cells: IndexCell[] = [];
	for (const [category, chains] of byCategory) {
		const typesInCategory = typesOf.get(category)?.size ?? 0;
		const inScope = [...shown].filter((c) => chains.has(c));
		const coverage = (chain: string) => chains.get(chain)?.size ?? 0;
		const eligible = inScope.filter(
			(c) =>
				typesInCategory > 0 &&
				coverage(c) / typesInCategory >= opts.minCoverage,
		);
		const { rankable, shared } = sharedSet(
			eligible,
			[...(typesOf.get(category) ?? [])],
			coverage,
			(chain, type) => chains.get(chain)?.has(type) ?? false,
		);
		const canRank = rankable.length > 0 && shared.length >= MIN_SHARED_TYPES;
		/** One Chain has nothing to be compared with: a total, no rank. */
		const alone = rankable.length < 2;
		const sharedSorted = [...shared].sort();
		const totals = new Map<string, { total: number; usesCard: boolean }>();
		if (canRank)
			for (const chain of rankable) {
				let sum = 0;
				let usesCard = false;
				for (const type of shared) {
					const value = chains.get(chain)?.get(type);
					if (!value) continue;
					sum += value.unit * (refQty.get(type) ?? 0);
					usesCard ||= value.usesCard;
				}
				totals.set(chain, { total: Math.round(sum), usesCard });
			}
		const sorted = [...totals.values()]
			.map((t) => t.total)
			.sort((a, b) => a - b);
		const cheapestTotal = sorted[0] ?? null;
		for (const chain of inScope) {
			const t = totals.get(chain);
			const rank = t && !alone ? sorted.indexOf(t.total) + 1 : null;
			cells.push({
				category,
				chain,
				typesPriced: coverage(chain),
				typesInCategory,
				ranked: t !== undefined,
				sharedTypes: canRank ? shared.length : 0,
				shared: canRank ? sharedSorted : [],
				totalMinor: t?.total ?? null,
				vsCheapestPct:
					!t || alone
						? null
						: cheapestTotal !== null && cheapestTotal > 0
							? Math.round((t.total / cheapestTotal - 1) * 1000) / 10
							: 0,
				rank,
				cheapest: rank === 1,
				usesCardPrices: t?.usesCard ?? false,
			});
		}
	}
	return cells;
}
