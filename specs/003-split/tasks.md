---

description: "Task list for the Split (003)"
---

# Tasks: The Split

**Input**: Design documents from `specs/003-split/`: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/ui.md](contracts/ui.md), [quickstart.md](quickstart.md).

**Prerequisites**: 001's tables (`country`, `chain`, `store`, `watched_settlement`, `source`, `run`, `product_type`, `product`, `price`), its `current_price(as_of, valid_on)` SQL function, its pure helpers in `src/lib/units.ts` (unit price, size band), its job queueing and `watchSettlement(code)` in `src/server/sources/kzp-file/watch.server.ts`. 002's `shopper_settings`, `trip`, `due_edit`, the Due list in `src/server/due/list.server.ts`, `src/routes/due.tsx` and `src/lib/i18n.ts`.

**Tests**: Required. Every task that adds behaviour starts with a failing test. Each acceptance scenario and edge case has a test whose name starts with its requirement or outcome ID, such as `split.min-saving-gate: a second Store that saves 3.20 GBP stays out`. A test task must fail before its implementation task starts.

**Organization**: Phases follow the plan's delivery order: (1) `split()` with the 20 hand-worked lists, (2) `offers()` and `getSplit` with the timing test, (3) `/stores`, then `/split`, then the pin toggle on `/due`. Story labels map tasks to the user stories in spec.md, so US1 has two phases.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task).
- **[Story]**: US1 Split a list across my stores (P1), US2 Pick my stores and cards (P1), US3 Pin a brand (P2).
- **SHARED**: the task edits a file that other areas (001, 002, 004) edit too. Do these tasks one at a time, pull the latest worktree state first, keep the edit additive and never mark two SHARED tasks on the same file as parallel. The shared files are `src/server/db/schema.server.ts`, `drizzle/`, `src/lib/query-keys.ts`, `src/lib/i18n.ts`, `src/routes/__root.tsx`, `e2e/stack.ts`, and 002's `src/routes/due.tsx` and `src/server/due.functions.ts`. This area changes none of `src/server/env.server.ts`, `src/start.ts` (no `/api` route, so `known` stays), `package.json` (no new library), `.github` or `.woodpecker`.

## Test commands

Unit and DB tests: `TEST_DATABASE_URL=postgresql://postgres:dev@127.0.0.1:39080/postgres bun test <file>`. Full line before the phase checkpoint is ticked: `bun run check && bun run build && bun run typecheck && TEST_DATABASE_URL=... bun run test && TEST_DATABASE_URL=... bun run test:e2e`. A run with skipped tests is not done.

---

## Phase 1: Setup

**Purpose**: Confirm the inputs from 001 and 002 exist and add this area's query keys.

- [x] T001 Confirm that `src/server/db/schema.server.ts` and `drizzle/` already hold 001's `country`, `chain` (with `loyalty_card_name`), `store`, `watched_settlement`, `product_type`, `product` (with `brand`) and `price` tables, the `current_price` function, and 002's `shopper_settings` and `trip` tables, and that 002 exports a function in `src/server/due/list.server.ts` that returns the Due list items of one Trip. If any is missing, stop and report which; do not create another area's table.
- [x] T002 SHARED Add `storeKeys`, `splitKeys` and, if 002 has not added it, `settingsKeys` to `src/lib/query-keys.ts`, each with an `all` key; `splitKeys.trip(tripId)` nests under `splitKeys.all`.

---

## Phase 2: Foundational

**Purpose**: Tables, the migration, the `Split` types and the test seed that every story uses.

**No story work starts until this phase is done.**

- [x] T003 SHARED Add the tables to `src/server/db/schema.server.ts`, with checks and keys as `data-model.md` defines them: `shopper_settings.max_stores` (add the column to 002's table, with its default), `shopper_country_setting.min_saving_minor` and its PK `(owner_sub, country_code)`, `my_store.store_id` and its PK `(owner_sub, store_id)`, `loyalty_card.chain_id` and its PK `(owner_sub, chain_id)`, `pinned_brand.brand` and its PK `(owner_sub, product_type_id)`, `split_snapshot.trip_id` (PK) and `split_snapshot.result`. Put the `max_stores` range and the `min_saving_minor >= 0` rule in check constraints. The "at most 20 per Country" rule of `data-model.md` `my_store` and the `loyalty_card_name` rule of `data-model.md` `loyalty_card.chain_id` are enforced in code (T019), not in the schema.
- [x] T004 SHARED Run `bun run db:generate` once, after 001's and 002's migrations are in `drizzle/`, and commit the new file under `drizzle/`. Read the SQL: it must only `CREATE TABLE` and `ALTER TABLE ... ADD COLUMN ... DEFAULT 2`; a `DROP` or a rename prompt means another area's schema is half-done, so stop and report it. Apply it to a throwaway database with `bun run migrate`.
- [x] T005 [P] Add the types `Split`, `SplitItem`, `Offer` and `NoOffer` to `src/lib/split.ts` (types only, no logic yet). `Split` and `SplitItem` follow `data-model.md` "Split (computed value)", including `Split.country`, `Split.savingMinor` (null with one Store), `Split.unpriced.reason` and `SplitItem.kind`. `Offer` is one item at one Store: `{productTypeId, storeId, productId, productName, sizeLabel, quantity, kind, costMinor, online, mayIncludeCard}`; `NoOffer` is `{productTypeId, storeId, reason: "no_fresh_price" | "pinned_brand_not_sold" | "no_size"}`. `src/lib/split.ts` stays pure: no import from `src/server/`.
- [x] T006 [P] Write the test seed in `src/test/split-seed.ts`: given a database URL, insert London Chains and Stores (Tesco with Clubcard, Sainsbury's with Nectar, Aldi), two Sofia Stores, sources with a fresh `ok` Run, Product types with size bands, Products and Prices (Shelf, Promo with `valid_to`, Card, an Online and an In-store price), a Shopper, an open London Trip and `due_edit` rows that make a Due list of a given size. It takes a size option so the timing test (T016) can ask for 40 items and 20 Stores. It is test code only, imported by DB tests and by `e2e/stack.ts`.

**Checkpoint**: the migration applies, `bun run typecheck` passes, and the existing template tests still pass.

---

## Phase 3: User Story 1, part 1: the Split engine (Priority: P1, delivery steps 1 and 2)

**Goal**: For an open Trip, `getSplit` returns the Split of its Due list across My stores, with totals, the cheapest single Store, the Saving, the Store the gate kept out and the unpriced items.

**Independent Test**: the 20 hand-worked lists in `src/lib/split-cases/` pass through `split()`, and `getSplit` on a seeded 15-item Trip with 3 London Stores returns the hand-worked answer of case 01.

### Tests for User Story 1 (write first, see them fail)

- [x] T007 [P] [US1] Write the 20 hand-worked cases in `src/lib/split-cases/`, one JSON file each: `{title, ids: string[], settings: {maxStores, minSavingMinor, country, myStoreOrder}, offers, noOffers, expected: Split}`. Work each answer by hand from research R2 and R3 and record the working in a `working` string field. The cases:
  - `01-fifteen-types-three-stores`: 15 types, 3 London Stores, N 2 (`split.at-most-n`, `split.lowest-total`, `split.shows-saving`)
  - `02-gate-keeps-second-store`: a second Store saves 320, Minimum saving 500, so one Store and `skipped.savingMinor` 320 (`split.min-saving-gate`, `split.reports-skipped-saving`)
  - `03-gate-admits-second-store`: the second Store saves 700 (`split.min-saving-gate`)
  - `04-n-three`: N 3, each added Store passes the gate (`split.at-most-n`)
  - `05-n-one`: N 1 gives the single cheapest Store (`split.at-most-n`)
  - `06-best-pair-excludes-best-single`: greedy addition would miss the best pair (`split.lowest-total`)
  - `07-tie-goes-to-store-in-use` (`split.fewer-stores-on-tie`)
  - `08-tie-between-two-used-stores`: the Store with more items wins, then the first in My stores (`split.fewer-stores-on-tie`)
  - `09-one-store-in-country`: `savingMinor` null, no `cheapestSingle` comparison shown (`split.shows-saving`)
  - `10-no-fresh-price`: item listed apart with `no_fresh_price`, out of every total (`split.unpriced-listed`)
  - `11-only-at-skipped-store`: reason `only_at_skipped_store` with that `storeId` (`split.unpriced-listed`, `split.reports-skipped-saving`)
  - `12-store-left-empty-is-dropped` (`split.fewer-stores-on-tie`)
  - `13-cheapest-single-prices-fewer-items`: `cheapestSingle.itemsCompared` k of n, Saving over those k items only (`split.shows-saving`)
  - `14-gate-on-store-that-only-adds-an-item`: a Store that prices one extra item but saves under 500 stays out (`split.min-saving-gate`)
  - `15-sofia-list-in-eur`: BG, Minimum saving 500 euro cents (`split.min-saving-gate`)
  - `16-six-stores-n-three` (`split.lowest-total`)
  - `17-nothing-priced`: every item unpriced, no Stores, total 0 (`split.unpriced-listed`)
  - `18-minimum-saving-zero`: a Store that saves 1 is added (`split.min-saving-gate`)
  - `19-set-tie-larger-coverage-wins`: two sets save the same, the one that prices more items wins, then the lower total (`split.lowest-total`)
  - `20-online-and-card-flags-pass-through`: `online` and `mayIncludeCard` reach the `SplitItem` (`split.shows-sources`)
- [x] T008 [US1] Write `src/lib/split.test.ts`: one test per case file, named `<first id>: <title>`, asserting `split(input)` deep-equals `expected`; a test `outcome.split-is-optimal: all 20 hand-worked lists give the lowest total`; and a test `outcome.split-instant: split() of 40 items over 20 Stores with N 5 runs in under 2 s` on generated offers.
- [x] T009 [P] [US1] Write pure tests for `offers()` in `src/server/split/offers.server.test.ts`, each over in-memory candidate rows: `split.any-brand-default: the cheapest Product by unit price inside the size band wins`, `split.any-brand-default: a Product outside the band is not a candidate`, `split.any-brand-default: a bigger pack in the band is costed as the pack bought and shows its size` (cost is pack price times the Due list quantity), `split.shows-sources: an Online price is marked online`, `split.shows-sources: a gov-file Promo price with may_include_card is a Promo and marked may need a card`, `split.unpriced-listed: no candidate with a size gives no_size`, `split.unpriced-listed: no fresh Price gives no_fresh_price`, `split.card-price-if-held: a Card price is ignored when no card is held` and `price.in-store-wins: a fresh In-store price at the Store beats the Chain's Online price`.

### Implementation for User Story 1

- [x] T010 [US1] Implement `split()` in `src/lib/split.ts` per research R2 (exhaustive search per size, gate between sizes, item assignment and tie rules, dropped empty Stores, unpriced items with reasons) and R3 (cheapest single Store, Saving over the items it prices, null with one Store) until T008 passes. Output fields follow `data-model.md` `Split.savingMinor`, `Split.skipped` and `Split.unpriced.reason`.
- [x] T011 [US1] Implement pure `offers()` in `src/server/split/offers.server.ts` per research R1 until T009 passes: candidate Products by type and band through `src/lib/units.ts`, In-store group before Online, lowest of Shelf and Promo (Card prices skipped for now; US2 adds them), lowest unit price wins, cost and `sizeLabel` from the pack. Output `SplitItem.kind` per `data-model.md`.
- [x] T012 [US1] Write the DB test in `src/server/split/offers.server.test.ts` (skipped without `TEST_DATABASE_URL`, seeded by `src/test/split-seed.ts`) for `loadOfferRows(db, {ownerSub, tripId})`: `split.fresh-prices-only: a Price past its source's freshness is not loaded`, `split.fresh-prices-only: a Promo price that ends before the Trip date is not used for that Trip` and `split.fresh-prices-only: a Promo valid on the Trip date is used`.
- [x] T013 [US1] Implement `loadOfferRows` in `src/server/split/offers.server.ts` as one SQL query over `current_price(as_of = today in the Country's time zone, valid_on = trip_date)` for the Trip's Product types and the Chains of the given Stores, until T012 passes. Reuse 001's function; do not reimplement freshness.
- [x] T014 [US1] Write the DB test `src/server/split/split.server.test.ts` for `buildSplit(db, ownerSub, tripId)`: `split.at-most-n: a seeded 15-item London Trip with 3 of My stores matches case 01`, `split.only-my-stores: a Shopper with My stores in London and Sofia gets only London Stores in a London Split`, `split.max-stores-setting: with no settings row N is 2 and the Minimum saving is 500`, `split.shows-saving: opening the Split twice leaves one split_snapshot row holding the latest result` (`data-model.md` `split_snapshot.trip_id`), `split.only-my-stores: another Shopper's Trip id is not found`, and `outcome.split-used: each opening tracks split.opened with the Shopper's sub` (through an injected fake of `track` from `@viktorbarzin/telemetry/server`).
- [x] T015 [US1] Implement `buildSplit` in `src/server/split/split.server.ts`: load the Trip for the owner, its Due list through 002's function, My stores in the Trip's Country in `added_at` order, the settings (defaults 2 and 500), the offer rows, then `offers()` and `split()`; upsert `data-model.md` `split_snapshot.result` keyed by `split_snapshot.trip_id`; call `track({event: "split.opened", userId, properties: {trip_id, stores, saving_minor}})`. Until T014 passes.
- [x] T016 [US1] Add the timing test `outcome.split-instant: buildSplit of a 40-item Trip over 20 Stores with N 5 answers in under 2 s` to `src/server/split/split.server.test.ts`, seeded with T006's size option. If it fails, fix the query or the search, not the limit.
- [x] T017 [US1] Add `getSplit` to `src/server/split.functions.ts`: `.validator()` with zod `{tripId: uuid}`, `requireMember(getRequest())`, then `buildSplit`. It publishes nothing; the snapshot is only for later comparison.

**Checkpoint**: T008, T009, T012, T014 and T016 pass. `getSplit` gives the right Split on seeded data with My stores inserted by the seed.

---

## Phase 4: User Story 2: Pick my stores and cards (Priority: P1, delivery step 3a)

**Goal**: A Shopper picks My stores per Country, marks the Loyalty cards they hold, and sets N and the Minimum saving on `/stores`; the Split uses only those Stores and only held cards' Card prices.

**Independent Test**: pick Stores and cards on `/stores`, then check that `getSplit` uses only those Stores and only the Card prices of held cards.

### Tests for User Story 2 (write first, see them fail)

- [x] T018 [P] [US2] Write DB tests in `src/server/split/my-stores.server.test.ts`: `stores.pick-per-country: a Shopper adds a London and a Sofia Store and each Country lists its own`, `stores.pick-per-country: a 21st Store in one Country is refused`, `stores.pick-per-country: adding a Sofia Store in a new settlement watches the settlement and queues kzp.backfill`, `stores.pick-per-country: a UK Store added by name and address records added_by_sub and joins My stores`, `stores.pick-per-country: searchStores filters by Chain, settlement and text`, `stores.pick-per-country: removing a Store takes it out of My stores only`, `stores.loyalty-cards: a card is held and then released`, `stores.loyalty-cards: a Chain without a loyalty_card_name is refused`, `split.max-stores-setting: N defaults to 2 and only 1 to 5 is accepted`, `split.min-saving-setting: the Minimum saving defaults to 500 per Country and refuses a negative amount`, and `stores.pick-per-country: each write publishes storeKeys.all and splitKeys.all to the owner's sub inside its transaction` (LISTEN as `src/server/items.server.test.ts` does).
- [x] T019 [P] [US2] Add to `src/server/split/offers.server.test.ts`: `split.card-price-if-held: a Tesco Card price is used when the Shopper holds a Clubcard` and `split.card-price-if-held: a Sainsbury's Nectar price is ignored without a Nectar card, so the Shelf or Promo price is used`; and to `src/server/split/split.server.test.ts`: `split.card-price-if-held: getSplit uses the held cards and the saved N and Minimum saving`.

### Implementation for User Story 2

- [x] T020 [US2] Implement `src/server/split/my-stores.server.ts` until T018 passes: list, search, add, remove, add a UK Store, set a card, set settings. Each write runs in one transaction and calls `realtime.publishInTx(tx, ownerSub, {type: "invalidate", keys: [storeKeys.all, splitKeys.all], source})`. Enforce `data-model.md` `my_store` (at most 20 per Country), `loyalty_card.chain_id` (Chain must have `loyalty_card_name`), `shopper_settings.max_stores` and `shopper_country_setting.min_saving_minor`. Adding a BG Store calls 001's `watchSettlement(code)` in `src/server/sources/kzp-file/watch.server.ts`, which adds the settlement to `watched_settlement` (no-op if present) and queues `kzp.backfill` for it.
- [x] T021 [US2] Give `offers()` the set of held Chain ids and let a Card price compete only for those Chains; pass the Shopper's `loyalty_card` rows and saved settings through `buildSplit` in `src/server/split/split.server.ts`. Until T019 passes.
- [x] T022 [US2] Add `listMyStores`, `searchStores`, `addMyStore`, `removeMyStore`, `addStore`, `setLoyaltyCard` and `setSplitSettings` to `src/server/stores.functions.ts`, each with a zod `.validator()` matching `contracts/ui.md` and `requireMember(getRequest())`, each a thin call into `my-stores.server.ts`.
- [x] T023 [US2] SHARED Add the `/seed-split` control endpoint to `e2e/stack.ts`: it calls `src/test/split-seed.ts` against the e2e database for a named mock user's `sub`. Leave the other areas' endpoints as they are.
- [x] T024 [US2] Write `e2e/stores.spec.ts` (fails until T025): on a phone-sized viewport, `stores.pick-per-country: a Shopper picks three London Stores and they show as my-store`, `stores.pick-per-country: a Sofia Store is picked by settlement, Chain and Store`, `stores.pick-per-country: a UK Store is added by Chain, name and address`, `stores.loyalty-cards: the Clubcard toggle stays on after reload`, `split.max-stores-setting: N is saved`, `split.min-saving-setting: the London Minimum saving is saved`; each test also asserts `collectErrors(page)` is empty.
- [x] T025 [US2] Build `src/routes/stores.tsx` per `contracts/ui.md`: per Country, My stores with remove (`my-store`), the Store picker (BG: settlement, Chain, Store; UK: Chain, known Stores, or add one), Loyalty cards as toggles (`loyalty-card`), N and the Minimum saving shown in the Country's currency. Queries use `storeKeys`; mutations invalidate them; `useRealtimeInvalidation` keeps other tabs current. Until T024 passes.
- [x] T026 [US2] SHARED Add the `/stores` strings in English and Bulgarian to `src/lib/i18n.ts` using GLOSSARY words (My stores, Loyalty card, Minimum saving), and a "My stores" link to the nav in `src/routes/__root.tsx`.

**Checkpoint**: T018, T019 and T024 pass; a Shopper can set up My stores without touching the database.

---

## Phase 5: User Story 1, part 2: the Split page (Priority: P1, delivery step 3b)

**Goal**: `/split` shows the Split of the open Trip.

**Independent Test**: with seeded Prices, three London Stores and a held Clubcard, `/split` shows every test id in `contracts/ui.md` with the hand-worked numbers.

### Tests for User Story 1, part 2 (write first, see them fail)

- [x] T027 [US1] Write `e2e/split.spec.ts` (fails until T028), following quickstart.md's e2e: seed through `/seed-split`, add three London Stores on `/stores`, hold a Clubcard, open `/split`. Tests: `split.at-most-n: at most 2 split-store blocks, each split-item under one Store`, `split.shows-saving: split-total, cheapest-single and saving show the hand-worked amounts`, `split.shows-sources: each split-item shows its price kind, and an Online price shows "online"`, `split.reports-skipped-saving: with a Minimum saving of 50 GBP, skipped-store names the Store and what it would save`, `split.unpriced-listed: an item with no fresh price is an unpriced-item with its reason and is not in split-total`, and `split.shows-saving: with one London Store no saving is shown`. Each asserts `collectErrors(page)` is empty.

### Implementation for User Story 1, part 2

- [x] T028 [US1] Build `src/routes/split.tsx` per `contracts/ui.md`: read the open Trip of the Due list's Country through 002's `getDueList`, then `getSplit` under `splitKeys.trip(tripId)`. Render each Store's items (product, size, quantity, kind, cost, "online", "may need a card") and total, the Split total, the cheapest single Store with "on k of n items" when it prices fewer, the Saving (hidden when `savingMinor` is null), the skipped Store and its saving, and unpriced items with their reasons. Money in the Trip's currency. Use the test ids in `contracts/ui.md`. Until T027 passes.
- [x] T029 [US1] SHARED Add the `/split` strings in English and Bulgarian to `src/lib/i18n.ts` (Split, Saving, unpriced reasons, "online", "may need a card") and a "Split" link to the nav in `src/routes/__root.tsx`.
- [x] T030 [US1] SHARED Test first in 002's due tests, then add `splitKeys.all` to the keys that `editDue` and `setTripDate` publish in `src/server/due.functions.ts` (or the `src/server/due/list.server.ts` writes they call), so an open `/split` tab refetches when the Due list changes. Name the test `split.lowest-total: a Due list edit invalidates the open Split`. Built: `splitKeys` sit under `dueKeys.all`, so the existing `dueKeys.all` publish already reaches the Split; `src/lib/query-keys.test.ts` and `e2e/split.spec.ts` hold the `split.lowest-total` tests and `due.functions.ts` is unchanged.

**Checkpoint**: T027 passes; the Split works end to end on seeded data.

---

## Phase 6: User Story 3: Pin a brand (Priority: P2, delivery step 3c)

**Goal**: A Shopper pins a brand on a Product type from `/due`, and the Split prices that item only from that brand.

**Independent Test**: pin a brand on one Product type and check that the Split prices only that brand for it, and lists it as unpriced when no Store sells the brand.

### Tests for User Story 3 (write first, see them fail)

- [x] T031 [P] [US3] Add to `src/server/split/offers.server.test.ts`: `split.pinned-brand: with a pin on "ground coffee, 227 g" only Products of that brand are candidates`, `split.pinned-brand: the pin matches "Lavazza " and "lavazza" after case and space folding` and `split.pinned-brand: a Store with no Product of the pinned brand gives pinned_brand_not_sold, not a cheaper brand`.
- [x] T032 [P] [US3] Write DB tests in `src/server/split/pins.server.test.ts`: `split.pinned-brand: setPinnedBrand sets, replaces and with null removes the pin`, `split.pinned-brand: brandsForType lists the brands seen for the type in the Country`, `split.pinned-brand: a pin write publishes dueKeys.all and splitKeys.all to the owner's sub`, and `split.pinned-brand: getSplit lists a pinned item that no Store sells as unpriced with pinned_brand_not_sold`.

### Implementation for User Story 3

- [x] T033 [US3] Implement pin reads and writes in `src/server/split/pins.server.ts` (set, remove, list for a Country, brands for a type), with `data-model.md` `pinned_brand.brand` folding applied on write and compare; add the pin filter to `offers()` and pass the Shopper's pins through `buildSplit`. Until T031 and T032 pass.
- [x] T034 [US3] Add `setPinnedBrand`, `brandsForType` and `listPinnedBrands({country})` to `src/server/split.functions.ts` with zod validators and `requireMember`. `listPinnedBrands` is new to the contract: add its row to `specs/003-split/contracts/ui.md` in the same change.
- [x] T035 [US3] Write `e2e/pin.spec.ts` (fails until T036): `split.pinned-brand: pinning a coffee brand on /due makes /split show only that brand for it`, and `split.pinned-brand: after the pin is removed the cheapest brand returns`. Assert `collectErrors(page)` is empty.
- [x] T036 [US3] SHARED Add a pin toggle with the brand picker to each item on 002's `src/routes/due.tsx`, reading pins through `listPinnedBrands` and brands through `brandsForType`, with the strings in `src/lib/i18n.ts` ("Pinned brand", "any brand"). Until T035 passes.

**Checkpoint**: all three stories pass their tests on their own.

---

## Phase 7: Polish and cross-cutting checks

- [x] T037 Check every requirement and outcome ID has a test: for each of `stores.pick-per-country`, `stores.loyalty-cards`, `split.max-stores-setting`, `split.min-saving-setting`, `split.only-my-stores`, `split.at-most-n`, `split.lowest-total`, `split.min-saving-gate`, `split.reports-skipped-saving`, `split.any-brand-default`, `split.pinned-brand`, `split.card-price-if-held`, `split.fresh-prices-only`, `split.fewer-stores-on-tie`, `split.shows-saving`, `split.shows-sources`, `split.unpriced-listed`, `outcome.split-is-optimal`, `outcome.split-instant` and `outcome.split-used`, `grep -rn` the ID in `src/` and `e2e/` test names. Add any missing test before going on.
- [x] T038 Run the full line (`bun run check && bun run build && bun run typecheck && TEST_DATABASE_URL=... bun run test && TEST_DATABASE_URL=... bun run test:e2e`) with no skipped tests. The template plumbing tests stay green.
- [x] T039 [P] Screenshot `/stores` and `/split` at a 390 px wide viewport on the built server with seeded data, using a throwaway Playwright script in `/dev/shm` (not committed and not the Playwright MCP browser). Read both screenshots and fix what reads badly on a phone.
- [x] T040 [P] Add to `specs/003-split/quickstart.md` "Live checks" the SQL that compares a Trip's `split_snapshot.result` totals with its confirmed Receipts, for outcome.saving-real, and the `split.opened` count per Shopper per week for outcome.split-used. Run both on the test database and check they return rows.
- [x] T041 Write what the build taught back into `specs/003-split/spec.md`, `data-model.md` and `contracts/ui.md` in the same commit as the code (living spec). Keep every ID; a change of meaning gets a new ID.

---

## Dependencies and execution order

### Phase dependencies

| Phase | Needs |
|---|---|
| 1 Setup | 001 and 002 schema and the Due list function (T001 checks) |
| 2 Foundational | Phase 1; blocks every story |
| 3 US1 engine | Phase 2 |
| 4 US2 | Phase 3 (T021 extends `offers()` and `buildSplit`) |
| 5 US1 page | Phase 4 (the e2e adds Stores on `/stores`) and 002's `getDueList` |
| 6 US3 | Phase 3 for `offers()` and `buildSplit`; T036 needs 002's `/due` page |
| 7 Polish | Phases 3 to 6 |

### Within each story

- Tests first, and they fail before their implementation task starts.
- Pure code (`split()`, `offers()`) before queries, queries before server functions, server functions before pages.
- SHARED tasks run one at a time across all areas.

### Parallel opportunities

- T005 and T006 run together after T004.
- T007 and T009 run together; T010 (`src/lib/split.ts`) and T011 (`offers.server.ts`) run together once their tests exist.
- T018 and T019 run together. T020 and T021 touch different files and can run together.
- T031 and T032 run together.
- T039 and T040 run together.
- Phase 6's T031 to T034 can run beside Phase 4 and 5 once Phase 3 is done; `offers.server.ts` and `split.server.ts` edits (T021, T033) must not overlap.

## Parallel example: User Story 1, part 1

```text
Task: "T007 Write the 20 hand-worked cases in src/lib/split-cases/"
Task: "T009 Write pure tests for offers() in src/server/split/offers.server.test.ts"
then
Task: "T010 Implement split() in src/lib/split.ts"
Task: "T011 Implement pure offers() in src/server/split/offers.server.ts"
```

## Parallel example: User Story 2

```text
Task: "T018 DB tests in src/server/split/my-stores.server.test.ts"
Task: "T019 Card price tests in offers.server.test.ts and split.server.test.ts"
then
Task: "T020 Implement src/server/split/my-stores.server.ts"
Task: "T021 Held cards in offers() and buildSplit"
```

## Implementation strategy

### MVP

Phases 1 to 3: a correct `getSplit` on seeded data, proven by the 20 hand-worked lists, the DB tests and the timing test. Then Phase 4 and 5, so a London Shopper can set up My stores and open `/split` before a shop. That is the first release worth deploying.

### Incremental delivery

1. Setup and Foundational: tables and migration.
2. US1 engine: `split()`, `offers()`, `getSplit`.
3. US2: `/stores`, Loyalty cards and settings.
4. US1 page: `/split`.
5. US3: Pinned brand on `/due`.
6. Polish: coverage check, full line, screenshots, live-check queries, spec sync.

## Notes

- The plan lists `offers.server.ts`, `split.functions.ts` and `stores.functions.ts`. These tasks add `split.server.ts`, `my-stores.server.ts` and `pins.server.ts` under `src/server/split/` for the database logic, so the server functions stay thin and the logic has DB tests, as the template's `items.server.ts` does.
- Prices, Products and Product types are shared data from 001; this area only reads them. Every write here is the Shopper's own and publishes to their `sub`.
- No live call to a grocery Chain and no Claude call happens in this area.
