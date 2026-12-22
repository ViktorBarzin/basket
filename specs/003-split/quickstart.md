# Quickstart: The Split

Prerequisites and the local check line are the same as `specs/001-prices/quickstart.md`. Shapes: `data-model.md`, `contracts/ui.md`.

## Scenario checks

`split()` is pure, so most checks are table tests in `src/lib/split.test.ts` over hand-worked lists in `src/lib/split-cases/` (20 lists, outcome.split-is-optimal). Each case is a JSON file: `title`, `ids`, the hand `working`, `settings`, My stores, the Due list `items`, each item's cost per Store (`costs`), the reasons for missing offers (`noOffers`) and the expected answer in the same short form; the test expands them into `split()`'s input and its full `Split`, and checks each total by brute force over every set of Stores of the same size.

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

e2e: the `split` Playwright project runs `e2e/stores.spec.ts`, `split.spec.ts` and `pin.spec.ts` after the Explore specs, since its Prices would change the Explore grid. `/seed-split` on the stack's control API writes the seed for a mock user; the first Split test adds three London Stores on `/stores`, holds a Clubcard and opens `/split`. With the Clubcard the seeded list gives a Split of £28.53 (Tesco £19.85, Aldi £8.68), Tesco alone £33.85 and a Saving of £5.32.

## Live checks

1. Open https://basket.viktorbarzin.me/split before a London shop, screenshot it, and note the Saving shown.
2. After the shop, photograph the Receipts; compare the Trip's `split_snapshot` with the Receipts' totals over 4 weeks (outcome.saving-real).
3. `split.opened` events per Shopper per week against Trips closed by Receipts give outcome.split-used.

Both queries below were run on a test database seeded by `src/test/split-seed.ts`, and each returned a row.

outcome.saving-real: each Trip's last Split (`split_snapshot.result`) against the confirmed Receipts of the Trip date, a day either side:

```sql
-- outcome.saving-real: each Trip's last Split against its confirmed Receipts
select t.owner_sub, t.id as trip_id, t.trip_date,
	(s.result->>'totalMinor')::int as split_total_minor,
	(s.result->>'savingMinor')::int as saving_shown_minor,
	count(r.id) as receipts,
	coalesce(sum(r.total_minor), 0) as receipts_total_minor
from split_snapshot s
join trip t on t.id = s.trip_id
join country c on c.code = t.country_code
left join receipt r on r.owner_sub = t.owner_sub
	and r.status = 'confirmed'
	and r.country_code = t.country_code
	and (r.purchased_at at time zone c.time_zone)::date
		between t.trip_date - 1 and t.trip_date + 1
group by t.owner_sub, t.id, t.trip_date, s.result
order by t.trip_date desc;
```

outcome.split-used: the `split.opened` events live in Rybbit (event pipeline), one per opening. The database keeps one snapshot per Trip, so it counts Trips with the Split opened at least once:

```sql
-- outcome.split-used, from the database: Trips per Shopper per week, and how many had the Split opened
select t.owner_sub, date_trunc('week', t.trip_date)::date as week,
	count(*) as trips,
	count(s.trip_id) as trips_with_split_opened
from trip t
left join split_snapshot s on s.trip_id = t.id
group by 1, 2
order by 2 desc, 1;
```
