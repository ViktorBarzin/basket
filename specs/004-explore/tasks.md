---

description: "Task list for Explore prices (004-explore)"
---

# Tasks: Explore prices

**Input**: Design documents from `specs/004-explore/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (view.md, ui.md, api-v1.md, mcp.md, sql-views.md, questions.md, agent-guide.md), quickstart.md

**Tests**: Required. Viktor works test first, and plan.md asks for one named test per acceptance scenario. Each test task comes before the code it covers and must fail before that code is written. Every test name starts with the requirement or outcome ID it proves, for example `index.like-for-like: a Chain under minCoverage is shown unranked`. Test files sit next to the code (`*.test.ts`, `*.server.test.ts`); browser tests sit in `e2e/`.

**Organization**: Phases follow the plan's delivery order (plan.md, "Delivery order", steps 1 to 9). Each step ends with its tests passing. A phase that delivers part of a user story carries that story's label.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task).
- **[Story]**: US1 Compare Chains across Categories, US2 Slice and dice prices, US3 An agent asks the same questions.
- **SHARED: ...** at the end of a description names files that other areas (001, 002, 003) or other agents also edit: `src/server/db/schema.server.ts`, `src/server/env.server.ts`, `src/start.ts`, `src/lib/query-keys.ts`, `drizzle/`, `package.json`, `.github/`, `.woodpecker/`, and 001 to 003 files that 004 changes. Never run two SHARED tasks on the same file at once. Pull the latest branch state before each one, and keep each edit to the lines the task names.
- Field rules come from `data-model.md`; a task cites them as `data-model.md Entity.field` instead of restating them.

## Before writing code

- `export PATH=/usr/local/bin:$PATH` (Bun 1.4.3).
- Load the TanStack skills named in AGENTS.md: `start-core`, `react-start`, `start-core/server-routes`, `start-core/server-functions`, `router-core` search params. Start 1.169 uses `.validator()`.
- Use GLOSSARY.md words in code and UI copy: Shopper, Country, Chain, Store, Category, Product type, Product, Price, Price index, Card price, Promo price, Shelf price.
- Server-only code lives in `src/server/**/*.server.ts`. `src/lib/view.ts`, `explore-rows.ts`, `price-index.ts` and `csv.ts` stay pure.
- Every Explore write that others see publishes inside its transaction: shared data (Categories, Price indexes) to `null`, agent links to the owner's `sub`.

---

## Phase 1: Setup

**Purpose**: Confirm 004's prerequisites and add the shared pieces every later phase uses.

- [ ] T001 Confirm 001 step 1 has landed on this branch: `price`, `product`, `product_type`, `chain`, `store`, `source`, `country` in src/server/db/schema.server.ts; the `current_price` SQL function in drizzle/ and the comparison pick in src/server/prices/query.server.ts; pg-boss in src/entrypoints/worker.ts; seeds in data/kzp-categories.json and data/uk-staples.json; `priceKeys` and `typeKeys` in src/lib/query-keys.ts. If any is missing, stop and report which one. Do not build 001 pieces here.
- [ ] T002 Add `@modelcontextprotocol/sdk` (pin the version: 1.32.3 or the latest 1.x on the day, checked with `npm view`) and `echarts` 6 with `bun add`; read the installed SDK's types for `McpServer.registerTool` and `WebStandardStreamableHTTPServerTransport` before Phase 7. SHARED: package.json, bun.lock
- [ ] T003 Write src/lib/query-keys.test.ts first: `explore.view-in-link: exploreKeys.view(view) sits under priceKeys.all`, `index.per-chain-per-category: indexKeys.all is ["prices", "index"]`, and that `categoryKeys` and `agentKeys` exist (contracts/view.md "Query keys").
- [ ] T004 Add `exploreKeys`, `indexKeys`, `categoryKeys` and `agentKeys` to src/lib/query-keys.ts so T003 passes. SHARED: src/lib/query-keys.ts

---

## Phase 2: Foundational, delivery step 1: Category

**Purpose**: Every Product type gets exactly one Category. The Index grid, the Category filter and the test fixtures all need it, so it blocks every story.

**Requirements**: category.every-type-has-one

### Tests first

- [ ] T005 [P] Write src/server/categories.server.test.ts (database): `category.every-type-has-one: the migration seeds the 12 Categories and the fixed other id`; `...: a Product type inserted without a Category lands in other`; `...: every seeded type has the Category its seed file names`; `...: moving a type writes category_move and the new category in one transaction`; `...: a move publishes categoryKeys.all, typeKeys.all and indexKeys.all to null and queues index.refresh for today in the type's Countries`; `...: a move to the same Category or to an unknown slug is refused`.
- [ ] T006 [P] Add to 001's src/server/types/assign.server.test.ts: `category.every-type-has-one: types.assign puts a new type in the Category it answers` and `...: an unknown category slug falls back to other`, against the claude-agent-service fake. SHARED: src/server/types/assign.server.test.ts (001)
- [ ] T007 [P] Write e2e/categories.spec.ts: `category.every-type-has-one: a Shopper moves a type on /categories and the type page shows the new Category`, and a second tab sees the move without reload.

### Implementation

- [ ] T008 Add the `category` and `category_move` tables, the `product_type.category_id` column with its default, and the index `product_type(category_id)` per data-model.md `category.id`, `category.slug`, `category.name_en`, `category.name_bg`, `category.sort_order`, `product_type.category_id`, `category_move.product_type_id`, `category_move.from_category_id`, `category_move.to_category_id`, `category_move.shopper_sub`. SHARED: src/server/db/schema.server.ts
- [ ] T009 [P] Give every type a `category` slug (data-model.md `category.slug`) in data/kzp-categories.json and data/uk-staples.json. Keep the type and Category slugs used in contracts/questions.md (`dairy-eggs`, `bakery`, `drinks`, `semi-skimmed-milk-2-pints`, `butter-250g`, `fresh-milk-3-1l`) present. SHARED: data/*.json (001)
- [ ] T010 Run `bun run db:generate` for T008, then add to the same migration the 12 seeded `category` rows (fixed ids, `other` = `00000000-0000-4000-8000-000000000001`) and the backfill of `product_type.category_id` from the seed files' slugs (data-model.md "Migrations"). Depends on T008, T009. SHARED: drizzle/
- [ ] T011 Add `category` (a slug from the list in the prompt; unknown slugs go to `other`) to `new_type` in src/server/types/assign.server.ts and in specs/001-prices/contracts/claude-calls.md, so T006 passes. SHARED: src/server/types/assign.server.ts, specs/001-prices/contracts/claude-calls.md (001)
- [ ] T012 Create src/server/explore/refresh.server.ts with `queueIndexRefresh(boss, country, day)`, which sends `index.refresh` with singleton key `country:day` (research R3). Phase 4 adds the job bodies.
- [ ] T013 Implement `listCategories` and `moveTypeCategory` in src/server/categories.server.ts: the move writes `category_move` and `product_type.category_id` in one transaction, publishes to `null` inside it, and calls `queueIndexRefresh` for today in each Country the type has Prices in (data-model.md `category_move.from_category_id`, `category_move.to_category_id`). T005 passes.
- [ ] T014 Add the `listCategories` and `moveTypeCategory` server functions in src/server/categories.functions.ts: `requireMember(getRequest())`, `.validator()` with zod `{typeId, category: slug}` (contracts/ui.md "Server functions").
- [ ] T015 Build src/routes/categories.tsx: each Category with its Product types and a "Move to" select per type, test ids `category-row` and `move-category`, realtime invalidation on `categoryKeys.all`.
- [ ] T016 Show the Category with a "change" link on 001's type page in src/routes/types/$typeId.tsx. T007 passes. SHARED: src/routes/types/$typeId.tsx (001)
- [ ] T017 Write the test data builder src/test/explore-data.ts: (a) a fixture day with GB Chains (gb-tesco, gb-aldi, gb-lidl, gb-asda and one more) and BG Chains (bg-kaufland, bg-lidl, bg-billa) whose answers to the 10 questions are known, holding Shelf, Promo, Card and `may_include_card` Prices, a stale Price, a Product outside its type's band, a Product with no size, a Chain that covers under half of a Category, and online-only Kaufland Prices; (b) a bulk mode that writes 400,000 open BG and 20,000 UK Prices with `generate_series` or COPY (research R5). Depends on T010.
- [ ] T018 [P] Write src/test/questions.ts: the 10 Views of contracts/questions.md as data, `<today>` taken from the fixture day, each with its expected answer from T017's fixture.

**Checkpoint**: Categories exist, can be moved, and the fixtures load. Story work can start.

---

## Phase 3: Delivery step 2: the View, Prices, Groups and Pivot (US2)

**Goal**: One View schema answered by one `runView`, shown on `/explore` with the View in the link.

**Independent test**: Build "UK, dairy, promo prices, last 7 days, grouped by Chain, sorted by unit price" (question 4), open its link in a new context and see the same rows.

**Requirements**: explore.filters, explore.group-and-sort, explore.pivot, explore.view-in-link, explore.no-cross-country-sums, the empty-view and stale edge cases.

### Tests first

- [ ] T019 [P] [US2] Write src/lib/view.test.ts (unit): `explore.filters: every filter parses alone and in any mix`; `explore.view-in-link: parse, normalise and serialise round-trip to the same View`; `...: two links that differ only in array order normalise equal`; `...: a lenient parse drops a bad key to its default and lists it in ignored`; `explore.no-cross-country-sums: with two Countries in scope, country is first in groupBy, pivot rows and sort`; the refinements of contracts/view.md (groups needs groupBy, pivot rows differ from cols, index needs one Country, from before to and at most 400 days); `agent.self-describing: z.toJSONSchema describes ViewSchema with every field's description`.
- [ ] T020 [P] [US2] Write src/server/explore/run-view.server.test.ts (database, fixture day): `explore.filters: each filter narrows to the expected rows`; `explore.group-and-sort: groups give count, min, median and max unit price with unit as the last key`; `...: every column sorts both ways`; `explore.pivot: cells hold the chosen value; a cell with two units gives a count and no price`; `explore.no-cross-country-sums: a GB and BG view never sums across Countries`; `explore.filters: a view that matches nothing names the filter that emptied it` (spec edge case); `explore.filters: stale Prices are flagged and stale include, exclude and only work` (fresh.stale-after-limit); `explore.filters: prices pages by keyset and a cursor from another view answers bad_cursor`; `explore.filters: a query over the statement timeout answers view_too_large` (set a short timeout in the test).
- [ ] T021 [P] [US2] Write e2e/explore.spec.ts: `explore.view-in-link: changing a filter updates the table in under 1 s and the link describes the view` (scenario 1); `explore.view-in-link: another Shopper opening the link sees the same view on their own data` (scenario 2, second browser context, second user); `explore.filters: an empty view says which filter emptied it and clears it`; `explore.no-cross-country-sums: removing the Country filter on Groups puts Country first`.

### Implementation

- [ ] T022 [US2] Write src/lib/view.ts: `Field`, `SortKey`, `Slug`, `ChainKey`, `IsoDate`, `ViewSchema` with `.describe()` on every key and no `.transform()`, the refinements, `viewDefaults`, `parseViewLenient`, `normaliseView` (contracts/view.md rules 1 to 4), and chain key helpers per data-model.md "Chain key". T019 passes.
- [ ] T023 [P] [US2] Write src/lib/explore-rows.ts: zod schemas `PriceRow` (data-model.md "Explore Price row", including `unitPriceMinor`, `unit` and `stale`), `GroupRow`, `PivotCell`, `PriceIndexRow` (data-model.md `PriceIndexRow.ranked`, `PriceIndexRow.totalMinor`, `PriceIndexRow.vsCheapestPct`, `PriceIndexRow.rank`, `PriceIndexRow.usesCardPrices`, `PriceIndexRow.day`), `ViewAnswer`, and the column metadata of contracts/view.md.
- [ ] T024 [US2] Add the indexes `product(product_type_id)`, `price(product_id) where seen_to is null` and `price(seen_from, seen_to)` (data-model.md "Indexes added"; skip any 001 already defines) and run `bun run db:generate`. SHARED: src/server/db/schema.server.ts, drizzle/
- [ ] T025 [US2] Write src/server/explore/prices-sql.server.ts: View to one SQL query for `prices` (`when: "current"` through 001's `current_price`; a range selects overlapping Price intervals), `groups` (`percentile_cont(0.5)`, unit last), `pivot`; keyset cursor bound to a hash of the normalised View; `q` matched with `COLLATE "und-x-icu"` (research R8).
- [ ] T026 [US2] Write src/server/explore/catalog.server.ts: Countries, Chains (key, name, card name), Categories (slug, names, type count), Sources (slug, kind, status), kinds, fields and sort keys (contracts/api-v1.md `/api/v1/catalog`).
- [ ] T027 [US2] Write src/server/explore/run-view.server.ts: `runView(db, shopper, view)` normalises, runs in a transaction with `SET LOCAL statement_timeout = '5s'`, dispatches by `show` (`index` answers `invalid_view` until T042), counts `emptiedBy` in the fixed order of research R4 only when rows are empty, fills `cardsHeld` from 003's `loyalty_card` for the Shopper, `ignored` and `asOf`, and maps errors to `invalid_view`, `bad_cursor`, `view_too_large`. T020 passes.
- [ ] T028 [US2] Add `runViewFn` and `getCatalog` to src/server/explore.functions.ts: `requireMember(getRequest())`, `.validator(ViewSchema)`, the session user is its own Shopper.
- [ ] T029 [P] [US2] Build src/components/explore/filter-bar.tsx (Country, Chains, Stores, Categories, Product types, brands, kinds, sources, date range or "current", stale, search text with a 250 ms debounce; options from `getCatalog`).
- [ ] T030 [P] [US2] Build src/components/explore/price-table.tsx (sortable headers; labels "online", "stale" greyed, "may need a card"; test ids `explore-table`, `explore-row`), groups-table.tsx (`group-row`), pivot-grid.tsx (`pivot-cell`, "mixed units") and empty-state.tsx (`explore-empty`, `emptied-by`, clear button) in src/components/explore/.
- [ ] T031 [US2] Build src/routes/explore.tsx: `validateSearch` with `parseViewLenient`, `stripSearchParams(viewDefaults)`, tabs `explore-tab-<show>`, `navigate({search, replace: true})` on change, `useQuery(exploreKeys.view(view))` with `placeholderData: keepPreviousData`, "Copy link" (`copy-link`), a notice for `ignored` keys, `useRealtimeInvalidation`, and the product event `explore.viewed {show}` (no View contents). T021 passes.
- [ ] T032 [US2] Add an "Explore" link to the header in src/routes/__root.tsx. SHARED: src/routes/__root.tsx

**Checkpoint**: Question 4 works in the browser and survives a copied link.

---

## Phase 4: Delivery step 3: the Price index (US1) MVP

**Goal**: The Index grid: Categories by Chains, the cheapest marked, coverage shown, like-for-like totals, "my cards".

**Independent test**: With one fixture day of UK Prices, open `/explore` and check the dairy row against the hand-worked index in T033.

**Requirements**: index.per-chain-per-category, index.like-for-like, index.cards-toggle, the stale and size-band edge cases.

### Tests first

- [ ] T033 [P] [US1] Write src/lib/price-index.test.ts (unit, a hand-worked dairy example): `index.per-chain-per-category: a total is the sum of best unit price times reference quantity, rounded once`; `index.like-for-like: totals use only the types every ranked Chain prices` (scenario 2); `...: each Chain shows its coverage as n of m`; `...: a Chain under minCoverage is shown unranked`; `...: under 3 shared types the Category has no ranking`; `...: tied totals share a rank`; `index.cards-toggle: card values count only for Chains whose card the Shopper holds` (scenario 3).
- [ ] T034 [P] [US1] Write src/server/explore/index.server.test.ts (database, fixture day): `index.per-chain-per-category: type_best live equals chain_type_best after index.refresh`; `...: a Product outside its type's size band does not count`; `...: a stale Price never enters an index` (fresh.stale-after-limit); `...: a view with Stores uses only those Stores and Chain-wide Prices`; `...: with no rows for the asked day the grid uses the latest earlier day and says so`; `...: index.refresh replaces one Country and day in one transaction and publishes indexKeys.all to null`; `...: index.backfill fills every day from the first Price`; `index.cards-toggle: with a Clubcard on file, Tesco's rows use Card prices and set usesCardPrices`.
- [ ] T035 [P] [US1] Write e2e/explore-index.spec.ts: `index.per-chain-per-category: the grid shows Categories by Chains with one cheapest badge per ranked row` (scenario 1); `index.like-for-like: a low-coverage Chain shows covers n of m, greyed` (scenario 2); `index.cards-toggle: My cards changes Tesco's cells and marks them card` (scenario 3); clicking a cell opens the Prices tab for that Category and Chain.
- [ ] T036 [P] [US1] Add to 001's src/server/metrics/gauges.server.test.ts: `index.per-chain-per-category: basket_index_last_refresh_timestamp_seconds is set per Country after a refresh`. SHARED: src/server/metrics/gauges.server.test.ts (001)

### Implementation

- [ ] T037 [US1] Add the `chain_type_best` table per data-model.md `chain_type_best.country_code`, `chain_type_best.day`, `chain_type_best.chain_id`, `chain_type_best.product_type_id`, `chain_type_best.best_unit_no_card`, `chain_type_best.best_unit_with_card`, `chain_type_best.price_id_no_card`, `chain_type_best.price_id_with_card`, `chain_type_best.product_id_no_card`, `chain_type_best.product_id_with_card`, `chain_type_best.store_count`, `chain_type_best.computed_at` (PK and a check that at least one `best_*` is set), then `bun run db:generate`. SHARED: src/server/db/schema.server.ts, drizzle/
- [ ] T038 [US1] Write the SQL function `type_best(country, day, store_ids)` in a custom migration (`bun run db:generate --custom`) per data-model.md "type_best": 001's `current_price(day, day)` and comparison pick, size band check, the no-card and with-card variants. SHARED: drizzle/
- [ ] T039 [P] [US1] Write src/lib/price-index.ts: reference quantity, type value, coverage, ranked Chains, shared types, totals, ranks, `vsCheapestPct`, `usesCardPrices` (research R2; data-model.md "Price index"). T033 passes.
- [ ] T040 [US1] Add the `index.refresh` body (delete the Country and day, insert from `type_best(country, day, null)`, publish `indexKeys.all` to `null`, all in one transaction) and `index.backfill` (from the first Price date) to src/server/explore/refresh.server.ts.
- [ ] T041 [US1] Register `index.refresh` and `index.backfill` and a 00:30 schedule in each Country's time zone in src/entrypoints/worker.ts, and queue `index.refresh` when a Run ends `ok` in src/server/collect/run.server.ts. SHARED: src/entrypoints/worker.ts, src/server/collect/run.server.ts (001)
- [ ] T042 [US1] Write src/server/explore/index.server.ts (rows from `chain_type_best`, or live `type_best` when the View names Stores; the as-of fallback; the Shopper's cards) and route `show: "index"` to it in src/server/explore/run-view.server.ts. T034 passes.
- [ ] T043 [US1] Build src/components/explore/index-grid.tsx and the Index tab and "My cards" switch in src/routes/explore.tsx: totals in the Country's currency, "+8%", coverage "12 of 15", the "cheapest" badge, greyed unranked cells, "too few shared items to rank", the "card" mark, "as of <day>", click to Prices; test ids `index-grid`, `index-row`, `index-cell`, `cheapest-badge`, `coverage`, `cards-switch`. T035 passes.
- [ ] T044 [US1] Add the gauge `basket_index_last_refresh_timestamp_seconds{country}` to src/server/metrics/gauges.server.ts. T036 passes. SHARED: src/server/metrics/gauges.server.ts (001)

**Checkpoint**: Story 1 works on its own. Steps 1 to 3 together are the MVP: the grid plus the Prices, Groups and Pivot tabs.

---

## Phase 5: Delivery steps 4 and 5: search, the type page chart, CSV export (US2)

**Goal**: Find Products by name in either language, see a Product type across Chains with its price history, and export any view.

**Independent test**: Export question 4 and get the same rows as the table; open a Product type and see its Products ranked by unit price and the 90-day chart.

**Requirements**: explore.search, explore.product-type-page, explore.export, the "export streams" edge case.

### Tests first

- [ ] T045 [P] [US2] Write src/server/explore/search.server.test.ts in its own database made with `LOCALE 'C' TEMPLATE template0` through the admin URL (research R8): `explore.search: a Bulgarian query in capitals finds the lower-case name`; `...: an English query finds the type and its Products`; `...: prefix matches rank above inner matches, then shorter names`.
- [ ] T046 [P] [US2] Write src/server/explore/history.server.test.ts: `explore.product-type-page: Products across Chains are listed by unit price, with out-of-band Products apart` (scenario 4); `...: history gives each Chain's lowest in-band unit price per day for 90 days, flagging stale days`.
- [ ] T047 [P] [US2] Write src/lib/csv.test.ts: `explore.export: fields with commas, quotes and line breaks are quoted per RFC 4180`; `...: money is written as decimal currency with its currency code apart`.
- [ ] T048 [P] [US2] Write src/server/explore/export.server.test.ts: `explore.export: the streamed CSV rows equal runView rows over several 2,000-row batches` (scenario 3); `...: no pool connection is held between batches`; `...: groups, pivot and index export in one query`; `...: the file is named basket-<show>-<date>.csv`.
- [ ] T049 [P] [US2] Write e2e/explore-export.spec.ts and add to 001's e2e/types.spec.ts: `explore.export: the downloaded file's rows equal the table's rows` (scenario 3); `explore.product-type-page: the type page ranks Products and shows the history chart` (scenario 4, `type-history-chart`); `explore.search: /types finds a type by its Bulgarian and English name` (`search-results`). SHARED: e2e/types.spec.ts (001)

### Implementation

- [ ] T050 [US2] Write src/server/explore/search.server.ts (Product names, brands, type names in both languages, `und-x-icu`, ranking of research R8) and add `searchCatalog` to src/server/explore.functions.ts. T045 passes.
- [ ] T051 [US2] Add the search box to 001's src/routes/types/index.tsx (results show both names, test id `search-results`) and point the header search there. SHARED: src/routes/types/index.tsx (001)
- [ ] T052 [US2] Write src/server/explore/history.server.ts (a `generate_series` over days joined to overlapping Price intervals, in-band only) and add `getTypeHistory` to src/server/explore.functions.ts. T046 passes.
- [ ] T053 [US2] Load the `dataviz` skill, then write src/components/charts/echarts.ts (`echarts/core`, line chart, grid, tooltip, legend, SVG renderer only) and src/components/explore/type-history-chart.tsx (one step line per Chain, stale stretches dashed, loaded with `React.lazy`), and add it to src/routes/types/$typeId.tsx. SHARED: src/routes/types/$typeId.tsx (001)
- [ ] T054 [P] [US2] Write the RFC 4180 encoder in src/lib/csv.ts. T047 passes.
- [ ] T055 [US2] Write src/server/explore/export.server.ts: a `ReadableStream` that runs the `prices` keyset query in batches of 2,000, taking and releasing a pool connection per batch; `groups`, `pivot` and `index` in one query; columns from the row schemas in order. T048 passes.
- [ ] T056 [US2] Add the route src/routes/api/v1/export[.]csv.ts (`appAuth.handleApi`, `readQuery` with the View as JSON, strict parse, `text/csv`, `content-disposition`), the "Export CSV" link (`export-csv`) in src/routes/explore.tsx, and the product event `explore.exported {show, rows}`. Add `/api/v1/export.csv` to `known` in src/start.ts. T049 passes. SHARED: src/start.ts

**Checkpoint**: Story 2 is complete in the browser.

---

## Phase 6: Delivery step 6: agent access and `/api/v1` (US3)

**Goal**: An agent with a token learns the interface from `openapi.json`, links to one Shopper, and gets the same rows as the browser.

**Independent test**: With a mock-Authentik token, call `POST /api/v1/query` with question 4 and compare its rows with the browser's.

**Requirements**: agent.token-required, agent.self-describing, agent.same-queries; part of agent.tools (`/api/v1/due`, `/api/v1/split`).

### Tests first

- [ ] T057 [P] [US3] Write src/server/agent/shopper.server.test.ts (database): `agent.token-required: a linked token resolves to its Shopper`; `...: an unlinked token resolves to its own sub with linked false`; `...: a session user is its own Shopper`; `...: a link code is 8 Crockford base32 characters, stored hashed, valid 10 minutes and usable once`; `...: a used or expired code answers link_code_invalid`; `...: a fourth unused code replaces the oldest`; `...: a new link for the same agent replaces the old one`; `...: last_used_at moves at most once an hour`; `...: unlinkAgent deletes only the owner's row`; `...: link writes publish agentKeys.all to the owner's sub`.
- [ ] T058 [P] [US3] Write src/server/agent/api-v1.server.test.ts (HTTP on the built server, `startMockAuthentik`): `agent.token-required: every token route answers 401 without a token or with a bad one` (scenario 3); `...: a member of the agents group is accepted and a non-member gets access_pending`; `...: agent-link takes a token only and links with a code`; `...: /me says linked after the link`; `...: /due and /split answer 409 agent_not_linked with the link steps`; `agent.same-queries: /api/v1/query rows equal runView rows for question 4` (scenario 2); `...: a pasted /explore link replays as the same View`; `...: a bad View answers invalid_view with the zod issues and a foreign link answers invalid_link`; `agent.self-describing: every route's live answer parses with its registry output schema`.
- [ ] T059 [P] [US3] Write src/server/agent/openapi.server.test.ts with the OpenAPI 3.1 meta-schema saved as src/server/agent/fixtures/openapi-3.1-schema.json: `agent.self-describing: every /api/v1 path in src/routeTree.gen.ts is in the registry` (scenario 1); `...: every registry example parses with its input schema`; `...: openapi.json is valid OpenAPI 3.1`; `...: openapi.json and guide.md answer without a token`.
- [ ] T060 [P] [US3] Write e2e/agents.spec.ts: `agent.token-required: /agents shows a one-time code and its expiry, lists an agent after it links, and Unlink removes it` (`link-code`, `agent-link-row`; the agent side uses a mock token over HTTP); `agent.same-queries: Use from an agent shows the current View as a curl call and an MCP call` (`agent-call`).

### Implementation

- [ ] T061 [US3] Add the `agent_link` and `agent_link_code` tables and the indexes `agent_link(owner_sub)` and `agent_link_code(owner_sub)` per data-model.md `agent_link.agent_sub`, `agent_link.owner_sub`, `agent_link.agent_username`, `agent_link.last_used_at`, `agent_link_code.code_hash`, `agent_link_code.owner_sub`, `agent_link_code.expires_at`, `agent_link_code.used_at`, `agent_link_code.used_by_sub`, then `bun run db:generate`. SHARED: src/server/db/schema.server.ts, drizzle/
- [ ] T062 [US3] Write src/server/agent/shopper.server.ts: `resolveShopper(user)` (data-model.md "Shopper resolution"), `createLinkCode`, `redeemLinkCode`, `listLinks`, `unlink`, `touchLastUsed`, publishing `agentKeys.all` to the owner's `sub`. T057 passes.
- [ ] T063 [US3] Add `createAgentLinkCode`, `listAgentLinks` and `unlinkAgent` to src/server/agents.functions.ts, with the product event `agent.linked`.
- [ ] T064 [P] [US3] Check that the body of 002's `getDueList` lives in src/server/due/list.server.ts (002 T056 puts it there), so the server function and `/api/v1/due` call one function; if it does not, move it there with 002's tests green. SHARED: src/server/due/list.server.ts, src/server/due.functions.ts (002)
- [ ] T065 [P] [US3] Split 003's `buildSplit` (behind `getSplit`) into `computeSplit` (no snapshot, no `split.opened`) and the snapshot write, with a test `agent.tools: computeSplit writes nothing` in src/server/split/split.server.test.ts; `getSplit` keeps its behaviour. SHARED: src/server/split/split.server.ts, src/server/split/split.server.test.ts (003)
- [ ] T066 [US3] Write src/server/agent/registry.server.ts: one entry per `/api/v1` route (method, path, operationId = the MCP tool name where one exists, summary, input and output zod schemas, one example), reusing `ViewSchema` and the row schemas.
- [ ] T067 [US3] Write src/server/agent/openapi.server.ts: OpenAPI 3.1 from the registry with `z.toJSONSchema(schema, {io})`, `components.schemas` for View and the rows, the bearer scheme with the `client_credentials` steps, `info.version` from the `SERVICE_VERSION` value env.server.ts already maps, `servers` from the request's origin. No new env read.
- [ ] T068 [P] [US3] Add src/routes/api/v1/openapi[.]json.ts and src/routes/api/v1/guide[.]md.ts (no token; the guide route serves src/content/agent-guide.md imported with `?raw`; create that file now with the outline headings of contracts/agent-guide.md, filled in T085).
- [ ] T069 [P] [US3] Add src/routes/api/v1/me.ts and src/routes/api/v1/agent-link.ts (token only; 400 `link_code_invalid`).
- [ ] T070 [P] [US3] Add src/routes/api/v1/catalog.ts, src/routes/api/v1/search.ts and src/routes/api/v1/types/$slug.ts (`readQuery` limits from contracts/api-v1.md).
- [ ] T071 [P] [US3] Add src/routes/api/v1/query.ts (View or `{link}` through Router's `parseSearch`, then strict parse, then `runView`).
- [ ] T072 [P] [US3] Add src/routes/api/v1/due.ts and src/routes/api/v1/split.ts (409 `agent_not_linked` with `{steps}` for an unlinked token).
- [ ] T073 [US3] Add every `/api/v1` path and `/api/mcp` to `known` in src/start.ts. SHARED: src/start.ts
- [ ] T074 [US3] Build src/routes/agents.tsx (the guide rendered, "Link an agent" with the code and expiry, the linked agents list with username, dates and "Unlink") and src/components/explore/agent-call-dialog.tsx opened from `/explore`. T058, T059 and T060 pass.

**Checkpoint**: An agent can link and query over HTTP.

---

## Phase 7: Delivery step 7: MCP at `/api/mcp` (US3)

**Goal**: An agent lists and calls six read-only tools that answer as `/api/v1` does.

**Independent test**: An MCP client with a mock token lists six tools and gets question 1's rows from `get_price_index`.

**Requirements**: agent.tools, agent.token-required, agent.same-queries.

- [ ] T075 [P] [US3] Write src/server/agent/mcp.server.test.ts (SDK `Client` with `StreamableHTTPClientTransport` against the built server): `agent.tools: tools/list names the six tools with input and output schemas and readOnlyHint` (scenario 4); `agent.token-required: /api/mcp answers 401 without a token`; `agent.token-required: get_split on an unlinked agent says agent_not_linked`; `agent.same-queries: query_prices structuredContent rows equal /api/v1/query rows for question 4`; `...: get_price_index accepts only show index`; `...: GET and DELETE answer 405`.
- [ ] T076 [US3] Write src/server/agent/mcp.server.ts: `buildMcpServer(shopper)` with `McpServer({name: "basket", version}, {instructions})` and `registerTool` for `get_catalog`, `search_products`, `query_prices`, `get_price_index`, `get_due_list`, `get_split`, schemas from the registry, `structuredContent` plus JSON text, errors as `isError` with the API's codes (contracts/mcp.md).
- [ ] T077 [US3] Add src/routes/api/mcp.ts with POST, GET and DELETE: `appAuth.handleApi`, `resolveShopper`, a new server and a new `WebStandardStreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true})` per request. T075 passes.

---

## Phase 8: Delivery step 8: schema `agent` (US3)

**Goal**: Read-only SQL views over shared data for agents that query Postgres directly.

**Independent test**: As `basket_agent_ro`, select from every view and get `permission denied` on `public.price` and on an insert.

**Requirements**: agent.read-only-sql.

- [ ] T078 [P] [US3] Write src/server/agent/sql-views.server.test.ts: `agent.read-only-sql: the agent role reads every agent view and nothing in public` (create `basket_agent_ro` before migrating); `...: no agent view has a Shopper column` (`*_sub`, `owner_*`, `receipt_*`); `...: the migration runs with and without the role`; `...: every view and column has a comment`.
- [ ] T079 [US3] Write a custom migration (`bun run db:generate --custom`) that creates schema `agent`, the 10 views of contracts/sql-views.md with `COMMENT ON VIEW` and `COMMENT ON COLUMN`, and a `DO` block that grants `USAGE` and `SELECT` to `basket_agent_ro` only if it exists. T078 passes. SHARED: drizzle/

---

## Phase 9: Delivery step 9: the guide, equality across surfaces, speed

**Goal**: The guide names everything, the three surfaces give equal rows on the 10 questions, and views answer in under 1 s on the large set.

**Requirements**: agent.guide, outcome.agent-matches-ui, outcome.explore-fast.

### Tests first

- [ ] T080 [P] [US3] Write src/server/agent/guide.server.test.ts: `agent.guide: names every route, tool and view` (reads the registry, the MCP tool list and `information_schema.views` for schema `agent`); `agent.guide: /api/v1/guide.md answers text/markdown without a token`.
- [ ] T081 [P] [US3] Write src/server/agent/questions.server.test.ts: for each of the 10 questions in src/test/questions.ts, `outcome.agent-matches-ui: <question>`: `runViewFn` rows, `/api/v1/query` rows and MCP `tools/call` rows are deep-equal and match the expected answer.
- [ ] T082 [P] [US3] Write e2e/questions.spec.ts: `outcome.agent-matches-ui: <question>`: open `/explore?<question's search>` and the table's rows equal the `/api/v1/query` rows.
- [ ] T083 [P] [US2] Write src/server/explore/speed.server.test.ts on T017's bulk set: `outcome.explore-fast: <question> answers in under 1 s` for each question; `...: changing the kinds filter of question 4 answers in under 1 s`; `...: a 100,000-Price grouped view answers in under 1 s`.

### Implementation

- [ ] T084 [US3] Check the current Claude Code MCP config field for a header command (`headersHelper` at plan time) in Claude Code's docs through context7, and note the field and its form in section 7 of src/content/agent-guide.md.
- [ ] T085 [US3] Write src/content/agent-guide.md per contracts/agent-guide.md (sections 1 to 9, one worked example each, plain short sentences), and name it in OpenAPI `info.description` (src/server/agent/openapi.server.ts) and the MCP `instructions` (src/server/agent/mcp.server.ts). T080 passes.
- [ ] T086 [US2] Only if T083 fails: add the UNLOGGED table of today's current Prices rebuilt by `index.refresh` (research R5) in src/server/db/schema.server.ts, drizzle/ and src/server/explore/refresh.server.ts, and point src/server/explore/prices-sql.server.ts at it for `when: "current"`. SHARED: src/server/db/schema.server.ts, drizzle/

**Checkpoint**: Every requirement ID has a passing test, except the two outcomes checked by hand.

---

## Phase 10: Polish, infra and live checks

- [ ] T087 Point the template's HTTP plumbing tests at 004 per AGENTS.md "Replacing the example": src/server/http.server.test.ts, cloud.server.test.ts and cloud-realtime.server.test.ts call `/api/v1/query` instead of `/api/items`. The e2e plumbing tests (e2e/auth.spec.ts, e2e/realtime.spec.ts, e2e/cloud.spec.ts and `/silent-item` in e2e/stack.ts) already drive 001's home page and `moveProductType` (001 T086, T087); leave them. SHARED: src/server/http.server.test.ts, src/server/cloud.server.test.ts, src/server/cloud-realtime.server.test.ts
- [ ] T088 Once no test of any area uses the `items` example, delete src/routes/api/items.ts, src/server/items.server.ts, src/server/items.server.test.ts and, if still present, src/server/items.functions.ts and `itemKeys` (001 T088 removes those two), remove `/api/items` from `known`, then drop the `items` table in its own `bun run db:generate` run (AGENTS.md "Migrations, in two steps"). SHARED: src/start.ts, src/lib/query-keys.ts, src/server/db/schema.server.ts, drizzle/
- [ ] T089 Run the full line from AGENTS.md "Test locally first" against the test database; no test may be skipped. Then check `bun run test 2>&1 | grep -oE '(category|index|explore|agent|outcome)\.[a-z-]+' | sort -u` lists every ID of spec.md except outcome.any-question-one-view and outcome.agent-answers-cold.
- [ ] T090 [P] Take screenshots of the Index grid, the Prices tab and `/agents` with a throwaway Playwright script under /dev/shm (not committed, not the Playwright MCP) against the server built from src/routes/explore.tsx and src/routes/agents.tsx, and read them.
- [ ] T091 Infra changes through Terraform in the infra repo (~/code/infra), after `presence claim`: `agents_group = "Basket Agents"` and `grant_types = ["authorization_code", "client_credentials"]` in stacks/basket `module "app"`; a service account in `Basket Agents` with its app-password token in Vault `secret/basket-agents` (stacks/authentik); role `basket_agent_ro` and `connection_limit` 12 (stacks/dbaas) with `agent_ro_url` in Vault `secret/basket` (stacks/vault); alert `BasketIndexStale` (26 h) in rule group `Basket` in stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl. Commit on master; CI applies; verify the live resources read only.
- [ ] T092 Research R9 risk check: one live `client_credentials` token request for the test agent against Authentik. If Authentik asks for the client secret, stop and ask Viktor (public client, or a second audience in `API_TOKEN_AUDIENCES`). Record the request in docs/research/2026-12-21-live-probes.md.
- [ ] T093 Live checks of quickstart.md: link the agent on `/agents`, `/api/v1/me` says `linked: true`; `select count(*) from agent.current_prices` as `basket_agent_ro` gives a number and an insert fails; the `index.refresh` gauge reports each Country.
- [ ] T094 outcome.agent-answers-cold, by hand: a blind agent through claude-agent-service with only the address, the token command and the 10 questions; compare its answers with contracts/questions.md and record the result in the commit body.
- [ ] T095 outcome.any-question-one-view, by hand: a person new to Basket answers the 10 questions on `/explore`, each under 30 s; record the times in the commit body and in specs/004-explore/quickstart.md's live checks if a step changed.
- [ ] T096 Write what the build taught back into specs/004-explore/spec.md in the same commit (new IDs only for changed meaning), and any non-obvious reason into an ADR under docs/adr/ that cites the IDs.

---

## Requirement coverage

| ID | Tests | Implementation |
|---|---|---|
| category.every-type-has-one | T005, T006, T007 | T008 to T016 |
| index.per-chain-per-category | T033, T034, T035, T036 | T037 to T044 |
| index.like-for-like | T033, T035 | T039, T042, T043 |
| index.cards-toggle | T033, T034, T035 | T027, T039, T042, T043 |
| explore.filters | T019, T020, T021 | T022, T025, T027 to T031 |
| explore.group-and-sort | T020 | T025, T030 |
| explore.pivot | T020 | T025, T030 |
| explore.view-in-link | T003, T019, T021 | T022, T031 |
| explore.export | T047, T048, T049 | T054 to T056 |
| explore.product-type-page | T046, T049 | T052, T053 |
| explore.search | T045, T049 | T050, T051 |
| explore.no-cross-country-sums | T019, T020, T021 | T022, T025 |
| agent.same-queries | T058, T060, T075 | T066, T071, T076 |
| agent.self-describing | T019, T058, T059 | T066 to T068 |
| agent.tools | T065, T075 | T064, T065, T072, T076, T077 |
| agent.token-required | T057, T058, T060, T075 | T061 to T063, T069, T074 |
| agent.read-only-sql | T078 | T079, T091 |
| agent.guide | T080 | T068, T085 |
| outcome.agent-matches-ui | T081, T082 | all of US2 and US3 |
| outcome.explore-fast | T083 | T024, T086 if needed |
| outcome.any-question-one-view | by hand, T095 | |
| outcome.agent-answers-cold | by hand, T094 | |

## Tasks that touch shared files

| File | Tasks |
|---|---|
| src/server/db/schema.server.ts | T008, T024, T037, T061, T086, T088 |
| drizzle/ | T010, T024, T037, T038, T061, T079, T086, T088 |
| src/lib/query-keys.ts | T004, T088 |
| src/start.ts | T056, T073, T088 |
| package.json, bun.lock | T002 |
| src/server/env.server.ts | none: 004 adds no env reads (T067 reads the existing `SERVICE_VERSION` mapping) |
| .github/, .woodpecker/ | none |
| 001 files | T006, T009, T011, T016, T036, T041, T044, T049, T051, T053 |
| 002 files | T064 |
| 003 files | T065 |
| src/routes/__root.tsx | T032 |
| template plumbing tests (src/server/http.server.test.ts, cloud.server.test.ts, cloud-realtime.server.test.ts) | T087 |

## Dependencies and execution order

### Phase dependencies

- Phase 1 needs 001 step 1 (T001). Phase 2 needs Phase 1.
- Phase 3 (US2, step 2) needs Phase 2.
- Phase 4 (US1, step 3) needs Phase 2 and T022, T023, T027 of Phase 3 (the View, row schemas and `runView`). Its cards toggle reads 003's `loyalty_card`; until 003's schema lands, T034's cards test and T035's cards scenario cannot pass.
- Phase 5 (US2, steps 4 and 5) needs Phase 3; T053 needs 001's type page.
- Phase 6 (US3, step 6) needs Phases 3 and 4 (`/api/v1/query` answers every `show`); T064 needs 002's `getDueList`, T065 needs 003's `buildSplit`.
- Phase 7 needs Phase 6 (registry, `resolveShopper`). Phase 8 needs Phase 4 (`chain_type_best` for `agent.price_index_inputs`).
- Phase 9 needs Phases 3 to 8. Phase 10 needs Phase 9; T092 and T093 need T091.

### Within each phase

- Tests are written first and fail, then the code makes them pass.
- Schema, then migration, then server module, then server function or route, then page.
- SHARED tasks on one file run one at a time.

### Parallel opportunities

- Phase 2: T005, T006, T007 together; T009 beside T008; T018 beside T017.
- Phase 3: T019, T020, T021 together; T023 beside T022; T029 and T030 together.
- Phase 4: T033 to T036 together; T039 beside T037 and T038.
- Phase 5: T045 to T049 together; T054 beside the rest.
- Phase 6: T057 to T060 together; T064 and T065 together; T068 to T072 together (one route file each).
- Phases 7 and 8 can run side by side after Phase 6, since they touch different files (T079 is SHARED on drizzle/ only).

## Parallel example: Phase 4 (US1)

```text
Task: "T033 [US1] src/lib/price-index.test.ts, the hand-worked dairy example"
Task: "T034 [US1] src/server/explore/index.server.test.ts, type_best equals chain_type_best"
Task: "T035 [US1] e2e/explore-index.spec.ts, grid, coverage and cards scenarios"
Task: "T036 [US1] 001's gauges test, basket_index_last_refresh_timestamp_seconds"
```

## Parallel example: Phase 6 (US3)

```text
Task: "T068 [US3] src/routes/api/v1/openapi[.]json.ts and guide[.]md.ts"
Task: "T069 [US3] src/routes/api/v1/me.ts and agent-link.ts"
Task: "T070 [US3] src/routes/api/v1/catalog.ts, search.ts, types/$slug.ts"
Task: "T071 [US3] src/routes/api/v1/query.ts"
Task: "T072 [US3] src/routes/api/v1/due.ts and split.ts"
```

## Implementation strategy

### MVP

1. Phases 1 and 2: Categories and fixtures.
2. Phase 3: the View and the Prices, Groups and Pivot tabs.
3. Phase 4: the Index grid.
4. Stop and check: question 1 and question 4 in the browser, the full test line green.

### Incremental delivery

Each later phase adds one step of the plan and ends green: search, chart and export (Phase 5), then the agent's HTTP access (Phase 6), MCP (Phase 7), SQL views (Phase 8), and the guide with the equality and speed tests (Phase 9). Phase 10 lands infra and the live and manual checks.
