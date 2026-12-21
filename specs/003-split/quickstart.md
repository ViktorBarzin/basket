# Quickstart: The Split

Prerequisites and the local check line are the same as `specs/001-prices/quickstart.md`. Shapes: `data-model.md`, `contracts/ui.md`.

## Scenario checks

`split()` is pure, so most checks are table tests in `src/lib/split.test.ts` over hand-worked lists in `src/lib/split-cases/` (20 lists, outcome.split-is-optimal). Each case is a JSON file of offers per item and Store, settings and the expected `Split`.

| Story | Case | Expect |
|---|---|---|
| 1, split across my stores | 15 types, 3 Stores, N = 2 | each item has one Store, at most 2 Stores, total equals the hand-worked lowest |
| 1, results | same | per-Store totals, Split total, cheapest single Store and total, Saving |
| 1, gate | a second Store saves 3.20 GBP, Minimum saving 5 | one Store; `skipped.savingMinor` 320 |
| 2, cards | Tesco Card price, card held; Sainsbury's Nectar price, no card | Tesco item at the Card price; Sainsbury's item at Shelf or Promo |
| 2, Country | My stores in London and Sofia, London Trip | only London Stores |
| 3, pinned brand | pin on "ground coffee, 227 g"; then remove the brand from every Store | priced only from that brand; then `unpriced` with `pinned_brand_not_sold` |
| Edges | no fresh price; tie on an item; one Store in the Country; Online price; Promo ending before the Trip date; bigger pack in band | listed apart with reason; tie goes to the Store in use; no Saving; "online" label; Promo not used; pack size shown |

DB test: `getSplit` on a seeded Trip with 40 items and 20 Stores answers in under 2 s (outcome.split-instant).

e2e: `DEV_USER=me`, seed prices from fixtures, add three London Stores on `/stores`, hold a Clubcard, open `/split`, check the test ids above.

## Live checks

1. Open https://basket.viktorbarzin.me/split before a London shop, screenshot it, and note the Saving shown.
2. After the shop, photograph the Receipts; compare the Trip's `split_snapshot` with the Receipts' totals over 4 weeks (outcome.saving-real).
3. `split.opened` events per Shopper per week against Trips closed by Receipts give outcome.split-used.
