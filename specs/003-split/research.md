# Research: The Split

Phase 0 for `specs/003-split/spec.md`. Prices, freshness and the comparison pick come from `specs/001-prices` (data model, research R8 and R11); the Due list, Trips and usual sizes come from `specs/002-receipts` (research R8 and R9). This file covers what the Split adds.

## R1. Offers: what one item costs at one Store

**Decision**: For each Due list item and each of My stores in the Trip's Country, the **offer** is built from `current_price(as_of = today, valid_on = trip_date)` (001 data model):
1. Candidate Products: Products of the item's Product type at that Store's Chain whose size is known and inside the type's size band (price.size-band); with a Pinned brand, only Products of that brand (split.pinned-brand).
2. Price per candidate: the Store's fresh In-store price group if it has one, else the Chain's Online prices (price.in-store-wins). Within the group, the lowest of Shelf, Promo valid on the Trip date, and Card when the Shopper holds that Chain's Loyalty card (split.card-price-if-held, split.fresh-prices-only).
3. The candidate with the lowest unit price wins (split.any-brand-default). The item's cost is that pack's price times the item's quantity on the Due list, and the Split shows the pack's size (edge case "bigger pack").
4. No candidate: the Store has no offer for the item, with a reason: `no_fresh_price`, `pinned_brand_not_sold`, or `no_size`.

A Promo price with `may_include_card` (Bulgarian gov file) counts as a Promo price, and the item shows "may need a card".

**Rationale**: Every rule above is a requirement; putting them in one pure function, `offers()`, gives one place to test them.

## R2. The Split algorithm

**Decision**: Exhaustive search over subsets of My stores, with the Minimum saving applied as a gate between sizes. With `C(S)` the items a set of Stores `S` can price and `total(S, I)` the sum, over items `I`, of each item's cheapest offer within `S`:
1. **One Store**: `current` is the Store that prices the most items, then has the lowest total.
2. **Next size** (while `|current| < N`): among all sets `T` of `|current| + 1` Stores with `C(T) ⊇ C(current)`, take the one with the largest `saving = total(current, C(current)) - total(T, C(current))`; ties go to the larger `C(T)`, then the lower total.
3. If `saving >= Minimum saving`, `current = T` and repeat; else stop and report `T`'s added Store and `saving` as the skipped saving (split.min-saving-gate, split.reports-skipped-saving).
4. Assign each item in `C(current)` to its cheapest Store in `current`; on a tie, to the Store that already has the most items, then the Store first in My stores (split.fewer-stores-on-tie). A Store left with no items is dropped, so the Split uses fewer Stores.
5. Items outside `C(current)` are listed apart with their reason and left out of every total (split.unpriced-listed). An item that only a skipped Store prices names that Store in its reason, and the skipped report lists those items with their cost there (`onlyPrices`, `onlyPricesMinor`; split.reports-skipped-items).

Found in the build: a step is taken only when it gains something, a saving above 0 or a newly priced item; a set that only ties gives no step and no skipped report, so a Store that would only take tied items stays out (case 12). When the best larger set does not hold every Store of `current`, the skipped Store is the added Store that takes the most items. Within one size, equal sets keep the first in My stores order. A random search over 400,000 small lists found no case where a chosen Store ends with no items, so the drop in step 4 is a safeguard.

My stores is capped at 20 per Country and N at 5, so the search is at most C(20,5) = 15,504 sets of 40 items, well inside 2 s in Bun (outcome.split-instant).

**Rationale**: The search is exact for each size (split.lowest-total), and the gate applies to every added Store, including one that would only price an extra item: the spec says a Store is added "only when doing so lowers the total by at least the Minimum saving", and adding a Store for one item is the extra trip the setting exists to avoid. So the Shopper can still choose that trip, the skipped report names the extra items and their cost apart from the saving, which is 0 when the Store only adds items; a report of "would save 0.00" alone read as if the item were lost for nothing (review, round 2). The hand-worked test lists (outcome.split-is-optimal) follow these steps.

**Alternatives**: Integer programming (exact, but a solver dependency for at most 15,504 sets); greedy store-by-store addition (misses the best pair when the best single Store is not in it).

## R3. Saving against the cheapest single Store

**Decision**: The cheapest single Store is step 1's Store. When it prices every item of the Split, `Saving = its total - the Split total`. When it prices fewer, both totals are taken over the items it prices, and the Split says "on k of n items". With one of My stores in the Country, no Saving is shown (edge case).

**Rationale**: split.shows-saving asks for a comparison "for the same list"; totals over different items would overstate or hide the Saving.

## R4. Where the Split runs

**Decision**: On request, in the web pod, through server function `getSplit({tripId})`: one SQL query loads every candidate Price for the Trip's types and Stores, then `split()` (pure TypeScript, `src/lib/split.ts`) runs. `getSplit` is a GET and writes nothing, because the page refetches it on focus, on every Due list or pin write, on resync and on each poll. Once per page opening, the page sends `openSplit({tripId})`, a POST that stores the result as the Trip's latest `split_snapshot`, so outcome.saving-real can compare it with the Receipts of that Trip later, and sends the product event `split.opened` (telemetry package) for outcome.split-used.

**Rationale**: Fast enough without a job; a snapshot is the only way to know later what Saving was shown.

## R5. My stores and Loyalty cards

**Decision**: `/stores` lists My stores per Country. Bulgarian Stores are picked from the gov-file Stores by settlement and Chain; picking one adds its settlement to `watched_settlement` (001) and queues a backfill. UK Stores are picked from Stores other Shoppers added, or added with Chain, name and address (001 `store.added_by_sub`). Loyalty cards are a list of Chains with a card name (`chain.loyalty_card_name`), toggled on or off. N and the Minimum saving per Country sit on the same page, with defaults 2 and 500 minor units.

**Rationale**: UK online Prices are national, so a London Store needs no location data to be priced; it exists to hold Receipt prices and to be a place in the Split.
