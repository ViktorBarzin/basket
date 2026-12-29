---

description: "Task list for 001-prices"
---

# Tasks: Prices

**Input**: Design documents from `specs/001-prices/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (ui, source-adapter, fetch-sidecar, claude-calls, metrics-and-alerts), quickstart.md

**Tests**: Required. Tests come first and must fail before the code they cover exists. Every acceptance scenario has a test whose name starts with its requirement ID, such as `price.in-store-wins: picks the gov-file price over eBag`. No test sends a live request; adapters run against saved responses through the fixture transport.

**Organization**: Phases follow the plan's delivery order (plan.md, "Delivery order"), so the London stories come before the Sofia story even though US2 is P2: Setup, Foundational, Deploy path, US1 (type page, then the UK source groups uk-direct, uk-fingerprint, uk-browser), US3, US4 (gauges, alerts, `/sources`), US2 (the bg group), Polish.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency on an unfinished task).
- **[Story]**: US1 to US4, from spec.md.
- **SHARED** marks a task that edits a shared file: `src/server/db/schema.server.ts`, `src/server/env.server.ts`, `src/start.ts`, `src/lib/query-keys.ts`, `drizzle/`, `package.json`, `.github/`, `.woodpecker/`. Two SHARED tasks on the same file never run at once, and other areas (002, 003, 004) may edit the same files, so pull before each one.
- Data-model constraints are cited as `data-model.md` `table.field`; the task does not restate them.

## Rules for every task

- Bun 1.4.3: `export PATH=/usr/local/bin:$PATH`. Load the TanStack skills (AGENTS.md table) before Start or Router code. Use `.validator()` (Start 1.169). Server-only code lives in `*.server.ts`.
- Live requests to a chain: at most one per endpoint during development, only to capture a fixture, and stop that chain at its first 401, 403 or 429. Append each probe to `docs/research/2026-12-21-live-probes.md` (date, host, request, transport, status, fixture). Never send personal details.
- Claude calls go only through claude-agent-service (`contracts/claude-calls.md`); tests use a fake server.
- The London proxy on the Flint 2 router is out of scope; only the `egress_unavailable` path is built.
- Full local line before any push: `bun run check && bun run build && bun run typecheck && TEST_DATABASE_URL=<admin url> bun run test && TEST_DATABASE_URL=<admin url> bun run test:e2e`, plus `(cd fetcher && uv run pytest)` once `fetcher/` exists. A run with skipped tests is not done.

---

## Phase 1: Setup

**Purpose**: Dependencies, seed files and the sidecar skeleton.

- [x] T001 SHARED Add `pg-boss` 12, `fflate`, `csv-parse` and `playwright-core` to `package.json` (versions from context7 and npm, exact pin for nothing but Start), add the script `collect` (`bun .output/entrypoints/collect.js`), and extend `build:entrypoints` to bundle `src/entrypoints/worker.ts` and `src/entrypoints/collect.ts` beside `migrate.ts`; run `bun install` and commit `bun.lock` in package.json
- [x] T002 [P] Create the sidecar project in `fetcher/pyproject.toml` (Python 3.13, `curl_cffi`, `pypdfium2`, a small HTTP server, `pytest`), with `fetcher/tests/` empty and `uv lock` run
- [x] T003 [P] Write `data/kzp-categories.json`: the 101 КЗП categories as Product types, each with `slug`, `name_bg`, `name_en`, `unit`, `band_min`, `band_max`, `kzp_category`, `search_terms_bg`, `search_terms_en` (research R9; the band comes from the category name, for example "Прясно мляко от 2% до 3,6% 1 л" gives 900 to 1,100 ml); fields per `data-model.md` `product_type.*`
- [x] T004 [P] Write `data/uk-staples.json`: about 60 UK staple Product types with `uk_staple: true`, English search terms and bands, including "semi-skimmed milk, 2 pints" at 500 to 2,500 ml (research R9)

---

## Phase 2: Foundational (blocking)

**Purpose**: Schema, seeds, unit maths, the run engine, transports, Price intervals, the comparison query, the Claude client, type assignment and the worker. Delivery order step 1. Everything here is proven with fixtures and the test database only.

**No user story starts before this phase passes the full local line.**

### Tests first

- [x] T005 [P] Write `src/lib/units.test.ts`: `price.unit-price:` per kg, per L and per piece from `amount_minor`, `size_quantity` and `pack_count`; pints to ml (1 pint = 568 ml); no size gives no unit price; `price.size-band:` inclusive band check on `size_quantity * pack_count`, and a Product with no size is outside every band
- [x] T006 [P] Write `src/server/collect/http.server.test.ts` against a local Bun HTTP server: `collect.one-attempt-per-run:` the first 401, 403 or 429 throws `SourceBlocked` and every later call in the run is refused without a request; no retry after a timeout or network error; `requests_by_status` counts statuses plus `timeout` and `network`; the per-source delay is kept; `max_requests` ends the run with `budget_exhausted`; `collect.london-fallback:` a Source with egress `london` and no `LONDON_PROXY_URL` sends no request and ends `failed` with `egress_unavailable`, and with the URL set the request goes through the proxy (direct) or carries `egress: "london"` (sidecar); an impersonate or browser Source with no `FETCH_SIDECAR_URL` or `CHROME_CDP_URL` ends `failed` with `transport_unavailable`
- [x] T007 [P] Write `src/server/collect/intervals.server.test.ts` (TEST_DATABASE_URL): `price.history-kept:` an unchanged amount opens no row, a changed amount closes the open row (`seen_to` the day before) and opens a new one; a snapshot Source closes rows of Products missing from the day; a partial Source closes nothing and moves `last_seen_on`; a size change creates a new Product and sets `superseded_by` on the old one, whose Prices keep their unit price
- [x] T008 [P] Write `src/server/collect/run.server.test.ts` (TEST_DATABASE_URL, a fake adapter): `collect.records-run:` a Run goes from `running` to exactly one of `ok`, `empty`, `blocked`, `failed`, with `prices_seen`, `prices_changed`, `products_new`, `requests_by_status`, `stop_status`, `stop_reason`; `ok` needs at least one Price; a snapshot Source rerun for the same `for_date` replaces its own Run; an older `running` Run is marked `failed` with `abandoned`; an item that fails to parse is skipped and counted, a response that fails the adapter schema ends `failed` with `parse_error: ...`; new Products queue `types.assign`; the end of the run publishes `priceKeys.all` and `sourceKeys.all` to topic `null` inside the write transaction; writes go in transactions of at most 5,000 observations
- [x] T009 [P] Write `src/server/collect/status.server.test.ts`: the derived status of a Source for each case in `data-model.md` "Derived status" (`stopped` by `retired_on` or `enabled = false`, `no_route`, receipt sources always `ok`, `blocked`, `failing` for `failed` and `empty`, `stale`, `ok`); test names start with `fresh.source-status-visible:`
- [x] T010 [P] Write `src/server/prices/query.server.test.ts` (TEST_DATABASE_URL): `fresh.stale-after-limit:` a snapshot Price is fresh while its Source's latest `ok` Run is within `freshness_days`, a partial Price while `last_seen_on` is, a leaflet Price while `as_of <= valid_to`; stale Prices come back flagged and unranked; `outcome.no-stale-as-current:` no stale Price is ever the picked Price; validity: `valid_from` and `valid_to` bound the Promo price to its dates (spec edge case "promo has ended"); `price.receipt-is-in-store:` a Price from a `receipt` Source seen within 14 days is a fresh In-store price at its Store (seed the `receipts-gb` Source and a Price row directly); `price.in-store-wins:` with synthetic Sources, a fresh `in_store` Price at a Store beats an `online` one; `collect.lidl-both-countries:` a `leaflet` Price counts for a Chain and type only when no other kind has a fresh Price for that type
- [x] T011 [P] Write `src/server/claude/client.server.test.ts` against a fake claude-agent-service in `src/test/fake-claude.server.ts` (002 and 004 reuse it): request shape (`/v1/chat/completions`, Bearer token, `no_tools: true`, model), the first JSON value in `choices[0].message.content` is zod-parsed, a malformed answer or a 503 throws, the 180 s timeout aborts
- [x] T012 [P] Write `src/server/types/assign.server.test.ts` (TEST_DATABASE_URL, fake Claude): `type.assigned-once:` an unassigned Product gets one type, brand and size, and a second run sends no call for it; `type.new-type-allowed:` a `new_type` answer adds a Product type with `origin = 'claude'`; `type.correction-sticks:` a Product with `type_source = 'shopper'` is never sent and never written; batches hold at most 100 Products of one Chain; `fixed_type_id` must come back unchanged; an unknown id or a missing Product fails the whole batch
- [x] T013 [P] Write `src/server/db/seed.server.test.ts` (TEST_DATABASE_URL, after migrate): `type.seeded-from-government-list:` 101 Product types with `kzp_category` 1 to 101 and `origin = 'seed'`; the UK staples exist with `uk_staple = true`; Countries GB and BG; the 11 UK Chains with their Loyalty card names; one `source` row per slug in plan.md (Co-op with `transport = 'none'`, `kzp-file` with `retired_on = 2027-08-09`); watched settlement 68134; running the seed twice changes nothing

### Schema and seeds

- [x] T014 SHARED Add `country`, `chain`, `store` and `watched_settlement` to src/server/db/schema.server.ts per `data-model.md` `country.code`, `country.currency`, `country.time_zone`, `chain.country_code`, `chain.slug` (unique per country), `chain.loyalty_card_name`, `chain.kzp_eik` (unique when set), `store.chain_id`, `store.external_key` (unique per chain when set), `store.settlement_code`, `store.city`, `store.address`, `store.added_by_sub`, `watched_settlement.settlement_code`
- [x] T015 SHARED Add `source`, `run` and `kzp_file` to src/server/db/schema.server.ts per `data-model.md` `source.slug`, `source.kind`, `source.coverage`, `source.transport`, `source.egress`, `source.enabled`, `source.freshness_days`, `source.max_requests`, `source.request_delay_ms`, `source.schedule`, `source.retired_on`, `source.settings`, `source.chain_id`, `run.for_date`, `run.outcome`, `run.finished_at`, `run.prices_seen`, `run.prices_changed`, `run.products_new`, `run.requests_by_status`, `run.stop_status`, `run.stop_reason`, `run.archive_key`, the unique `(source_id, for_date)` for snapshot Sources, `kzp_file.file_date`, `kzp_file.archive_key`, `kzp_file.bytes`, `kzp_file.sha256`, `kzp_file.loaded_run_id`
- [x] T016 SHARED Add `product_type`, `product` and `type_correction` to src/server/db/schema.server.ts per `data-model.md` `product_type.slug`, `product_type.name_en`, `product_type.name_bg`, `product_type.unit`, `product_type.band_min`, `product_type.band_max` (with a check `band_min <= band_max`), `product_type.kzp_category`, `product_type.search_terms_en`, `product_type.search_terms_bg`, `product_type.uk_staple`, `product_type.origin`, `product.chain_id`, `product.code`, `product.brand`, `product.size_quantity`, `product.size_unit`, `product.pack_count`, `product.ean`, `product.product_type_id`, `product.type_source`, `product.type_assigned_at`, `product.superseded_by`, `product.raw`, `product.first_seen_run_id`, the partial unique `(chain_id, code) where superseded_by is null`, `type_correction.product_id`, `type_correction.from_type_id`, `type_correction.to_type_id`, `type_correction.shopper_sub`
- [x] T017 SHARED Add `price` to src/server/db/schema.server.ts per `data-model.md` `price.product_id`, `price.store_id`, `price.source_id`, `price.kind`, `price.amount_minor` (check `> 0`), `price.may_include_card`, `price.valid_from`, `price.valid_to`, `price.seen_from`, `price.seen_to`, `price.last_seen_on`, `price.receipt_line_id`, `price.run_id`, the unique open-row index `(product_id, store_id, source_id, kind) where seen_to is null` (with `store_id` null treated as equal, `nulls not distinct`) and the history index `(product_id, seen_from)`
- [x] T018 SHARED Run `bun run db:generate` for the new tables only, keeping `items` (AGENTS.md "Replacing the example", step one of two), in drizzle/
- [x] T019 SHARED Add a custom migration (`bunx drizzle-kit generate --custom`) defining the SQL function `current_price(as_of date, valid_on date)` per `data-model.md` "Current Price" (fresh and valid rules, snapshot vs partial last sighting, leaflet `valid_to`), in drizzle/
- [x] T020 Implement the idempotent seed in src/server/db/seed.server.ts (insert on conflict do nothing, so Shopper edits to seeded rows survive) for Countries, Chains (`data-model.md` `chain.loyalty_card_name`: Clubcard, Nectar, More Card, Lidl Plus), every 001 `source` row with its kind, coverage, transport, schedule in the Country's time zone, settings validated by the adapter's zod schema, `request_delay_ms` 3000 for `tmarket-online`, the receipt Sources `receipts-gb` and `receipts-bg` with `freshness_days` 14, the Product types from data/kzp-categories.json and data/uk-staples.json, and settlement 68134; call it from src/entrypoints/migrate.ts after the migrations
- [x] T021 SHARED Add `typeKeys`, `priceKeys` and `sourceKeys` to src/lib/query-keys.ts, leaving `itemKeys` until US3 removes it
- [x] T022 SHARED Read `CLAUDE_AGENT_URL`, `CLAUDE_AGENT_TOKEN` (or `CLAUDE_AGENT_TOKEN_FILE`), `FETCH_SIDECAR_URL`, `CHROME_CDP_URL`, `LONDON_PROXY_URL` and `JOB_POOL_MAX` (default 3) in src/server/env.server.ts, each optional, with cases added to src/server/env.server.test.ts

### Engine and services

- [x] T023 [P] Implement src/lib/units.ts (pure, no server imports) until T005 passes
- [x] T024 Implement `SourceHttp` over the `direct` (Bun fetch, proxy when egress is `london`), `impersonate` (POST to the sidecar per `contracts/fetch-sidecar.md`) and `browser` (a function the Ocado adapter passes in) transports in src/server/collect/http.server.ts, enforcing `data-model.md` `source.max_requests`, `source.request_delay_ms`, `source.egress`, until T006 passes
- [x] T025 [P] Implement the fixture transport in src/server/collect/fixture-transport.server.ts: maps a request to a file in the adapter's `fixtures/` by a per-adapter key function, answers 404 for an unknown request, and with a forced status (`--fixture-status 403`) answers that status
- [x] T026 [P] Implement Price intervals in src/server/collect/intervals.server.ts per `data-model.md` `price.seen_from`, `price.seen_to`, `price.last_seen_on`, `product.superseded_by`, until T007 passes
- [x] T027 [P] Implement the derived Source status in src/server/collect/status.server.ts until T009 passes
- [x] T028 Implement the run engine and the adapter registry in src/server/collect/run.server.ts and src/server/sources/registry.server.ts (types `SourceAdapter`, `Observation`, `SourceHttp` from `contracts/source-adapter.md`; product upsert, size parsing through src/lib/units.ts, Store lookup by `store.external_key`, Run record per `data-model.md` `run.outcome`, `run.stop_status`, `run.stop_reason`; publish with `realtime.publishInTx` to `null`), until T008 passes
- [x] T029 [P] Implement the archive helper in src/server/collect/archive.server.ts on top of `bucket()` from src/server/bucket.server.ts: stream a body to a key, return bytes and sha256; with no Bucket it throws, so archiving Sources end `failed` with `archive_unavailable`
- [x] T030 Implement the comparison query in src/server/prices/query.server.ts on `current_price`: per type and Country, the picked Price per Chain (UK) or per Store (BG) with in-store-first, leaflet fallback, lowest eligible kind (Card only marked, since holding a card is 003), unit price, size band filter, stale rows apart, until T010 passes
- [x] T031 [P] Implement the Claude client in src/server/claude/client.server.ts per `contracts/claude-calls.md` until T011 passes
- [x] T032 Implement the `types.assign` job body in src/server/types/assign.server.ts per `contracts/claude-calls.md` "types.assign", writing `data-model.md` `product.product_type_id`, `product.type_source` (`claude`, never over `shopper`), `product.type_assigned_at`, `product.brand`, `product.size_quantity`, `product.size_unit`, `product.pack_count`, and new types with `product_type.origin` `claude`, until T012 passes
- [x] T033 [P] Implement the active types in src/server/collect/active-types.server.ts: for GB, the Product types with `uk_staple = true` (002 adds types with a recent Purchase); for BG, every type with Bulgarian search terms
- [x] T034 Implement the worker in src/entrypoints/worker.ts: pg-boss on its own pool of `JOB_POOL_MAX`, one schedule per enabled Source from `source.schedule` in the Country's time zone, queue `collect.<slug>` per Source (one at a time per Source), queue `types.assign` with concurrency 2 and one retry after 10 minutes, graceful stop on SIGTERM
- [x] T035 Implement the CLI in src/entrypoints/collect.ts: `--source <slug>`, `--fixtures`, `--fixture-status <code>`, `--zip <path>`, `--date <ISO>`; it runs one Source once through the run engine and prints the Run row as JSON
- [x] T036 Run the full local line; every Foundational test passes and none is skipped

**Checkpoint**: The engine runs a fake adapter end to end against the test database.

---

## Phase 3: Deploy path (blocks every live run)

**Purpose**: Get the app, the worker and the sidecar running at basket.viktorbarzin.me so live source runs can start. Infra tasks are in the infra repo, through Terraform with `presence claim` first and a plan before each apply; a commit on infra master is applied by CI, then the live result is read. This phase can run beside US1's fixture work; it must finish before T061.

- [x] T037 SHARED Add a job building and pushing `ghcr.io/viktorbarzin/basket-fetch` from `fetcher/Dockerfile` to .github/workflows/build.yml, next to the app image job
- [x] T038 SHARED Make .woodpecker/deploy.yml also set the `basket-worker` Deployment's `worker` and `fetch` images and wait for its rollout
- [ ] T039 [P] infra: database `basket = { connection_limit = 10 }` and its rotating role in stacks/dbaas/modules/dbaas/app_databases.tf and stacks/vault/app_db_roles.tf (research R2)
- [ ] T040 [P] infra: Vault `secret/basket` keys `better_auth_secret`, `oidc_client_id`, `oidc_client_secret`, `claude_agent_token` (copied from `secret/claude-agent-service` `api_bearer_token`); commit messages name the path, never a value
- [ ] T041 [P] infra: bucket `basket = { namespace = "basket", quota_gib = 20, key_version = 1 }` in stacks/garage/main.tf `local.app_buckets`
- [ ] T042 infra: new stacks/basket/ with `module "app"` (tanstack_app, `signup_mode = "request"`), the bucket ExternalSecret, the `basket-worker` Deployment (`entrypoints/worker.js`, `JOB_POOL_MAX=3`, `CLAUDE_AGENT_URL`, `CHROME_CDP_URL`, `FETCH_SIDECAR_URL=http://127.0.0.1:8081`) with the `fetch` sidecar container (liveness `GET /healthz`), modelled on stacks/real-estate-crawler/wrongmove-jobs.tf
- [ ] T043 [P] infra: chrome-service NetworkPolicy admits namespace `basket` on port 9222 in stacks/chrome-service
- [ ] T044 [P] infra: GitHub mirror and CI secrets with scripts/offinfra-onboard
- [ ] T045 Verify live: both Deployments ready, the migrate init container ran, `homelab k8s db basket -- "select slug, enabled from source order by slug"` lists every seeded Source, and https://basket.viktorbarzin.me answers after sign-in

---

## Phase 4: User Story 1, see today's UK prices for a Product type (P1) MVP

**Goal**: A London Shopper opens a Product type and sees one row per UK Chain with unit price, kind, source and date seen.

**Independent Test**: Run one daily UK collection, open "semi-skimmed milk, 2 pints", check three rows against the Chains' websites by hand.

### 4a. Type pages (fixtures)

- [x] T046 [P] [US1] Write e2e/types.spec.ts with Prices written through `bun run collect --fixtures` for `asda-algolia`, `tesco-xapi` and `aldi-search` (or seeded rows until those adapters exist): `price.has-kind-and-source:` "semi-skimmed milk, 2 pints" shows one `type-row` per Chain with unit price, `price-kind`, source and date seen; `price.card-needs-card:` the Tesco rows show a Shelf price and a Card price labelled "Clubcard"; `price.size-band:` a 1 pint and a 4 pint bottle in the band are ranked by price per litre, and a Product outside the band is listed apart; `price.online-labelled:` UK rows carry `label-online` (done as e2e/prices.spec.ts on seeded rows through e2e/prices-control.ts)
- [x] T047 [P] [US1] Write src/server/prices.functions.test.ts (TEST_DATABASE_URL, served build): `searchTypes`, `getTypeComparison` and `getProduct` answer 401 to a signed-out caller and the shapes in `contracts/ui.md` to a member; `price.history-kept:` `getProduct` returns every interval of a Product
- [x] T048 [US1] Implement `searchTypes`, `getTypeComparison`, `getProduct` and `listSources` in src/server/prices.functions.ts per `contracts/ui.md`, each behind `requireMember(getRequest())`, calling src/server/prices/query.server.ts
- [x] T049 [P] [US1] Build src/routes/types/index.tsx: search Product types by name, filtered by Country, in the Shopper's language (contracts/ui.md)
- [x] T050 [US1] Build src/routes/types/$typeId.tsx: rows ranked by unit price within the band, labels "online", "stale", "may need a card", the Card price naming its Loyalty card, the outside-band list, test ids from `contracts/ui.md`; invalidates on `typeKeys` and `priceKeys` through `useRealtimeInvalidation`
- [x] T051 [P] [US1] Build src/routes/products/$productId.tsx: name, code, Chain, size, type and the price history intervals (the move control comes in US3)

### 4b. UK sources: uk-direct (Asda, Iceland, Aldi, Morrisons)

Each adapter lives in `src/server/sources/<slug>/` with `index.server.ts`, `fixtures/` and `index.server.test.ts`. Its fixture is one live request per endpoint, recorded in the probes file.

- [x] T052 [P] [US1] Capture one Algolia search response for "semi skimmed milk" (app `8I6WSKCCNV`, index `ASDA_PRODUCTS`, zone `EN`) to src/server/sources/asda-algolia/fixtures/, then write src/server/sources/asda-algolia/index.server.test.ts: `collect.uk-daily: asda-algolia` parses Products, sizes and Shelf prices, and `OFFER`/`WASPRICE` items as a Promo plus a Shelf price
- [x] T053 [P] [US1] Capture one Algolia response (app `FAWURXX413`, `r1_iceuk_production__products__default`, `Referer: https://www.iceland.co.uk/`) to src/server/sources/iceland-algolia/fixtures/, then write src/server/sources/iceland-algolia/index.server.test.ts: `collect.uk-daily: iceland-algolia` uses headline `price.GBP`, Promo from `productPromotions`, keeps `matrixPrices` in `raw`
- [x] T054 [P] [US1] Capture one `asl.api.aldi.co.uk/commerce/v3/product-search` response (`servicePoint=C091`, `limit=60`) to src/server/sources/aldi-search/fixtures/, then write src/server/sources/aldi-search/index.server.test.ts: `collect.uk-daily: aldi-search` reads pence Shelf prices
- [x] T055 [P] [US1] Capture one `groceries.morrisons.com/api/webproductpagews/v6/product-pages/search` response to src/server/sources/morrisons-ws/fixtures/, then write src/server/sources/morrisons-ws/index.server.test.ts: `collect.uk-daily: morrisons-ws` gives Shelf, Promo and More Card prices; `price.card-needs-card: morrisons-ws` marks the Card price
- [x] T056 [P] [US1] Implement src/server/sources/asda-algolia/index.server.ts (type-driven, first page per active type, settings in `data-model.md` `source.settings`) until T052 passes, and register it
- [x] T057 [P] [US1] Implement src/server/sources/iceland-algolia/index.server.ts until T053 passes, and register it
- [x] T058 [P] [US1] Implement src/server/sources/aldi-search/index.server.ts until T054 passes, and register it
- [x] T059 [P] [US1] Implement src/server/sources/morrisons-ws/index.server.ts until T055 passes, and register it
- [ ] T060 [US1] Run the full local line, then `bun run collect --source <slug> --fixtures` for each uk-direct Source and open `/types/<semi-skimmed milk>` with `DEV_USER=me bun run dev`; read the rows
- [ ] T061 [US1] After Phase 3, deploy and run each uk-direct Source live once, one at a time (`kubectl -n basket exec deploy/basket-worker -c worker -- bun entrypoints/collect.js --source <slug>`), reading its Run before the next; stop and report on any `blocked`

### 4c. UK sources: uk-fingerprint (fetch sidecar, Tesco, Sainsbury's, Waitrose, M&S, Lidl UK and its leaflet fallback)

- [x] T062 [P] [US1] Write fetcher/tests/test_app.py against a local HTTP server: `/fetch` sends exactly one upstream request and never retries, returns every upstream status as 200 with `status`, `headers`, `body_base64`, `final_url`, `elapsed_ms`; 400 on a non-https URL or bad timeout; 502 `timeout` and `network`; 503 `egress_unavailable` for `london` with no `LONDON_PROXY_URL`; cookies are sent; `/pdf/pages` returns text per page and a JPEG only for a page with no text layer; `GET /healthz` answers `200 ok`
- [x] T063 [US1] Implement fetcher/app.py (curl_cffi `impersonate`, listen on 127.0.0.1:8081 only, pypdfium2 for `/pdf/pages`) and fetcher/Dockerfile until T062 passes
- [x] T064 [P] [US1] Capture one `xapi.tesco.com` GraphQL `search` response through the local sidecar to src/server/sources/tesco-xapi/fixtures/ (choose a query with a Clubcard Price item), then write src/server/sources/tesco-xapi/index.server.test.ts: `collect.uk-daily: tesco-xapi` parses Shelf and Promo prices; `price.card-needs-card: tesco-xapi` a Clubcard Price is a Card price
- [x] T065 [P] [US1] Capture one Sainsbury's `gol-services/product/v1/product?filter[keyword]=` response through the sidecar to src/server/sources/sainsburys-api/fixtures/, then write src/server/sources/sainsburys-api/index.server.test.ts: `collect.uk-daily: sainsburys-api` with Shelf, Promo and Nectar Card prices (the probe got Akamai's 403, so the tests run on a synthetic fixture; see sainsburys-api/fixtures/README.md)
- [x] T066 [P] [US1] Capture one Waitrose `productcontent/search/-1` response (`Authorization: Bearer unauthenticated`) through the sidecar to src/server/sources/waitrose-content/fixtures/, then write src/server/sources/waitrose-content/index.server.test.ts: `collect.uk-daily: waitrose-content` with Shelf and Promo prices
- [x] T067 [P] [US1] Capture one M&S `/food/_data/api/fetch-plp` response (cookie `MS_FOOD_STORE=919`) through the sidecar to src/server/sources/ms-plp/fixtures/, then write src/server/sources/ms-plp/index.server.test.ts: `collect.uk-daily: ms-plp` reads a category page, gives each Product the type hint from the category map in `source.settings`
- [x] T068 [P] [US1] Write src/server/sources/lidl-gb/index.server.test.ts on the existing fixtures/search-milk.json (no new live request): `collect.lidl-both-countries: lidl-gb` maps `productId`, `fullTitle`, `brand.name`, `price.packaging.text`; Promo plus Shelf when `oldPrice` or `deletedPrice` is higher; the Lidl Plus price is a Card price; `validFrom` and `validTo` from `regionsPrices["1"].currentPrice` else `storeStartDate`/`storeEndDate` as Europe/London dates; an item with no price is skipped and counted; paging stops at `offset >= numFound` or 5 requests
- [x] T069 [P] [US1] Implement src/server/sources/tesco-xapi/index.server.ts until T064 passes, and register it
- [x] T070 [P] [US1] Implement src/server/sources/sainsburys-api/index.server.ts until T065 passes, and register it (built on the synthetic fixture; a live run ends `blocked` until a browser route is tried)
- [x] T071 [P] [US1] Implement src/server/sources/waitrose-content/index.server.ts until T066 passes, and register it
- [x] T072 [P] [US1] Implement src/server/sources/ms-plp/index.server.ts (category-driven) until T067 passes, and register it
- [x] T073 [P] [US1] Implement src/server/sources/lidl-gb/index.server.ts (category `10068374` listing, `partial` coverage) with its item parser in src/server/sources/lidl-gb/parse.server.ts so `lidl-bg-offers` can reuse it, until T068 passes, and register it
- [x] T074 [US1] Capture one `endpoints.leaflets.schwarz/v4/overview?client_locale=lidl/en-GB` response and one leaflet PDF's `/pdf/pages` answer to src/server/sources/lidl-gb-leaflet/fixtures/, then write src/server/sources/lidl-gb-leaflet/index.server.test.ts with a fake Claude: `collect.lidl-both-countries: lidl-gb-leaflet` archives a new flyer at `leaflets/lidl-gb/<flyer id>.pdf` (`data-model.md` `run.archive_key`), sends each page's text (or JPEG) to `leaflet.offers`, writes Prices whose `valid_to` is the leaflet end date; a day with no new flyer is `ok` when the overview still lists a valid flyer
- [x] T075 [US1] Implement src/server/sources/lidl-gb-leaflet/index.server.ts and the `leaflet.offers` call in src/server/claude/client.server.ts until T074 passes, and register it (the call lives in src/server/sources/lidl-gb-leaflet/offers.server.ts on `completeJson`; contracts/claude-calls.md says so)
- [ ] T076 [US1] Run the full local line and `(cd fetcher && uv run pytest)`; then, after Phase 3, run each uk-fingerprint Source live once, one at a time, reading its Run before the next

### 4d. UK sources: uk-browser (Ocado over chrome-service, Co-op)

- [x] T077 [US1] Capture one Ocado search answer through chrome-service (`CHROME_CDP_URL`, a fresh context loads ocado.com once, then calls `webproductpagews/v6/product-pages/search` from the page) to src/server/sources/ocado-cdp/fixtures/, then write src/server/sources/ocado-cdp/index.server.test.ts with a fake browser transport: `collect.uk-daily: ocado-cdp` parses Shelf and Promo prices, and the context is closed at the end of the run, also after a block
- [x] T078 [US1] Implement src/server/sources/ocado-cdp/index.server.ts with `playwright-core` `chromium.connectOverCDP` as its browser transport, until T077 passes, and register it
- [x] T079 [US1] Co-op: send one probe of the Co-op product search through chrome-service and record it. If it shows prices, add src/server/sources/coop-cdp/ the same way as T077 and T078 and set the `co-op` Source's transport to `browser` in src/server/db/seed.server.ts; otherwise keep `transport = 'none'` and add a test in src/server/collect/status.server.test.ts that the Co-op Source shows `no_route` and the worker schedules nothing for it (one probe passed Imperva, but the deals page shows no product prices: Co-op keeps `transport = 'none'`; status.server.test.ts and worker.server.test.ts check `no_route` and no schedule)
- [x] T120 [US1] Sainsbury's over chrome-service: save one search page loaded through chrome-service to src/server/sources/sainsburys-cdp/fixtures/, write src/server/sources/sainsburys-cdp/index.server.test.ts with a fake page driver (`collect.uk-daily: sainsburys-cdp` Shelf, Promo and Card prices from the page's flight payload; the context is closed at the end of the run, also after a block), implement the adapter, register it, and retire `sainsburys-api`
- [ ] T080 [US1] Run the full local line; after Phase 3, run `ocado-cdp` live once and read its Run
- [ ] T081 [US1] Independent Test of US1: after one scheduled daily UK collection, open https://basket.viktorbarzin.me/types, pick "semi-skimmed milk, 2 pints", screenshot it with a throwaway Playwright script under /dev/shm, read the screenshot, and check three rows against the Chains' websites by hand

**Checkpoint**: US1 works on its own with live UK Prices.

---

## Phase 5: User Story 3, correct a wrong Product type (P2)

**Goal**: A Shopper moves a Product to another Product type; the move is shared and survives later runs.

**Independent Test**: Move one Product, check comparisons use the new type, run the next collection, check it kept the type.

- [x] T082 [P] [US3] Write src/server/types/move.server.test.ts (TEST_DATABASE_URL): `type.shopper-corrects:` a move sets `type_source = 'shopper'`, writes a `type_correction` row and publishes `typeKeys.all` and `priceKeys.all` to `null` in the same transaction; a move to a new type creates it with `origin = 'shopper'`; `type.correction-sticks:` rerunning the Source's collect and `types.assign` afterwards keeps the Shopper's type
- [x] T083 [P] [US3] (in e2e/types.spec.ts, with its data in e2e/prices-control.ts) Add to e2e/types.spec.ts: `type.shopper-corrects:` on `/products/<flavoured milk>` the Shopper uses `move-type` to pick "flavoured milk drink", and the Product shows under the new type and no longer under the old one without a reload, also in a second tab of another Shopper
- [x] T084 [US3] Implement the move in src/server/types/move.server.ts per `data-model.md` `type_correction.*`, `product.type_source`, `product_type.origin`, until T082 passes
- [x] T085 [US3] Add `moveProductType` to src/server/prices.functions.ts per `contracts/ui.md` and the "Move to another type" control (`move-type`) to src/routes/products/$productId.tsx, until T083 passes
- [x] T086 [US3] Replace the example's home page: src/routes/index.tsx becomes the Product type search for signed-in Shoppers (its own label and a `type-search` container test id, present when empty), keeping the signed-out landing page
- [x] T087 [US3] (done with a worker-style write: e2e/types-control.ts writes a Product type with or without the realtime event; move to `moveProductType` once it exists) Point e2e/auth.spec.ts, e2e/realtime.spec.ts and e2e/cloud.spec.ts at the new page and at `moveProductType` as the shared write (fan-out to another tab; wait for the list to load, since other tests' rows are there), and make `/silent-item` in e2e/stack.ts change a Product's type behind the app's back for the resync test
- [x] T088 [US3] SHARED Delete the items example. Done in the foundation step: the plumbing tests and `known` in src/start.ts point at `GET /api/v1/sources` (src/routes/api/v1/sources.ts, the Source statuses for agents), and drizzle/0003_drop_items.sql drops `items`; 004 may move them to `/api/v1/query`
- [ ] T089 [US3] Run the full local line, then the Independent Test on the live site with one real Product

**Checkpoint**: US1 and US3 work together; corrections are shared.

---

## Phase 6: User Story 4, know when a price source has stopped (P3)

**Goal**: Viktor gets an alert the day a Source stops; Shoppers never see stale Prices as current. Delivery order step 5.

**Independent Test**: Make one Source fail its run; check the alert fires and its Prices show as stale.

- [x] T090 [P] [US4] Write src/server/metrics/gauges.server.test.ts (TEST_DATABASE_URL): `fresh.alert-on-stop:` after a `blocked` Run the scrape shows `basket_source_last_run_outcome{outcome="blocked"} 1` and 0 for the other outcomes, and `basket_source_active` is 0 for a stopped or `no_route` Source; every metric and label in `contracts/metrics-and-alerts.md` is present, read from Postgres at scrape time
- [x] T091 [P] [US4] Write a test in src/server/collect/collect-cli.server.test.ts that runs the built `collect` entrypoint: `collect.one-attempt-per-run:` `--source tesco-xapi --fixtures --fixture-status 403` sends one request, ends `blocked` with `stop_status` 403, and reports the answer on stdout
- [x] T092 [P] [US4] Write e2e/sources.spec.ts: `fresh.source-status-visible:` `/sources` shows one `source-row` per Source with Chain, Country, status, last good run, last outcome and stop reason; `fresh.stale-after-limit:` with a Source's last `ok` Run moved 3 days back, the type page shows its rows with `label-stale` and leaves them out of the ranking (done inside e2e/prices.spec.ts)
- [x] T093 [US4] Implement src/server/metrics/gauges.server.ts on the `@viktorbarzin/metrics` registry (collect callbacks that query Postgres) until T090 passes
- [x] T094 [US4] SHARED Register the gauges in the web process in src/start.ts (or src/server/nitro-plugin.server.ts if that is where the registry is wired)
- [x] T095 [US4] Build src/routes/sources.tsx on `listSources` until T092 passes
- [ ] T096 [US4] infra: add `basket_.+` to the keep allowlist and rule group `Basket` (`BasketSourceStopped`, `BasketSourceStale`, as in `contracts/metrics-and-alerts.md`, descriptions saying how to read the last Runs and not to retry from the devvm) in stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl; check the rules with `promtool check rules`
- [ ] T097 [US4] Verify live: the `basket_source_*` series are in Prometheus and the `Basket` group is in the rules list; tell Viktor to switch the group on at notify.viktorbarzin.me
- [ ] T098 [US4] Run the full local line, then the Independent Test with `--fixture-status 403` on the live worker for one Source (no outside request is sent with `--fixtures`) and read `/sources` and the alert

**Checkpoint**: UK collection is watched; stops alert the same day.

---

## Phase 7: User Story 2, see today's Bulgarian prices per Store (P2)

**Goal**: A Sofia Shopper picks a Store and sees its gov-file Shelf and Promo prices, plus Online prices for Products the file lacks. Delivery order step 6, the bg group: kzp file with archive and backfill, T Market, eBag, Glovo (Kaufland, Billa, Fantastico), lidl.bg offers.

**Independent Test**: Load one day's gov file, open "fresh milk 3%, 1 L" for a Sofia Store, compare with that Store's rows in the file.

### Gov file, archive and backfill

- [x] T099 [US2] Capture the `/opendata` page and one day's ZIP (two live requests), keep the full ZIP outside the repo, and commit a trimmed sample with a few Chains, Sofia and non-Sofia Stores and categories 1 to 101 as src/server/sources/kzp-file/fixtures/2026-12-20-sample.zip plus the page as fixtures/opendata.html; build the sample with a throwaway script under /dev/shm, not committed
- [x] T100 [P] [US2] Write src/server/sources/kzp-file/index.server.test.ts (TEST_DATABASE_URL, fixture transport, in-memory Bucket fake): `collect.bg-government-file:` a Sofia Store gets its Shelf price and its Promo price with `may_include_card = true`; non-watched Stores and Products are loaded but get no Prices; a Chain is found or created by the ЕИК in the file name; a renamed Store is a new Store; `collect.archive-government-file:` the ZIP is in the Bucket at `kzp/<date>.zip` with a `kzp_file` row before parsing starts, also when parsing fails; catch-up fetches every linked ZIP `kzp_file` lacks, oldest first; a missing previous-day ZIP ends `failed` with `file_missing`; `type.seeded-from-government-list:` each row's category assigns its seeded type with `type_source = 'rule'` and sends it to `types.assign` as fixed; from `retired_on` the Source is `stopped`
- [x] T101 [P] [US2] Write src/server/sources/kzp-file/backfill.server.test.ts (TEST_DATABASE_URL): watching a new settlement queues `kzp.backfill`, which reads the archived ZIPs oldest first and writes that settlement's Prices only
- [x] T102 [US2] Implement src/server/sources/kzp-file/index.server.ts (`fflate` streaming unzip one CSV at a time, `csv-parse`, archive before parse per `data-model.md` `kzp_file.*`, `store.external_key`, `store.settlement_code`, `price.may_include_card`, `source.retired_on`), until T100 passes, and register it
- [x] T103 [US2] Implement `kzp.backfill` in src/server/sources/kzp-file/backfill.server.ts, register it in src/entrypoints/worker.ts, and add `watchSettlement(code)` in src/server/sources/kzp-file/watch.server.ts for 003's My stores, until T101 passes

### Online shops

- [x] T104 [P] [US2] Capture one tmarketonline.bg search page and one product page to src/server/sources/tmarket-online/fixtures/, then write src/server/sources/tmarket-online/index.server.test.ts: `collect.bg-online-shops: tmarket-online` reads JSON-LD `sku`, `barcode` (into `product.ean`) and price, fetches product pages only for unknown Products, and keeps 3 s between requests (the one probe of tmarketonline.bg got a Cloudflare 403: no route, so no fixture; the Source has `transport = 'none'` and status.server.test.ts checks `no_route`)
- [x] T105 [P] [US2] Send one probe to eBag's web app JSON call and record it. With a route, save it to src/server/sources/ebag/fixtures/ and write src/server/sources/ebag/index.server.test.ts: `collect.bg-online-shops: ebag` parses Products and Prices with `storeKey` null; with no route, set the Source to `transport = 'none'` in src/server/db/seed.server.ts and test its `no_route` status
- [x] T106 [P] [US2] Send one probe per Glovo store (Kaufland, Billa, Fantastico) and record each. With a route, save fixtures under src/server/sources/glovo-kaufland/, glovo-billa/ and glovo-fantastico/ (one shared parser in src/server/sources/glovo/parse.server.ts) and test `collect.bg-online-shops: glovo-<chain>`, including Kaufland's 8-digit codes joining the gov-file Product; a store with no route stays `no_route` as in T105 (each category reads only its first section; later sections need one more probe)
- [x] T107 [P] [US2] Capture lidl.bg's home page, one campaign page and one `/q/api/search?assortment=BG` page (direct, cookies kept) to src/server/sources/lidl-bg-offers/fixtures/, then write src/server/sources/lidl-bg-offers/index.server.test.ts: `collect.lidl-both-countries: lidl-bg-offers` reuses src/server/sources/lidl-gb/parse.server.ts with EUR amounts and `storeKey` null; record in the test whether the 7-digit `ians` match the gov file's Lidl codes and attach offers to the gov-file Product when they do; a 401 on the probe moves the Source to `impersonate` (lidl.bg serves the items in campaign pages, so no `/q/api/search` capture; the item parser is lidl-gb's)
- [x] T108 [P] [US2] Implement src/server/sources/tmarket-online/index.server.ts until T104 passes, and register it (no adapter: see T104)
- [x] T109 [P] [US2] Implement src/server/sources/ebag/index.server.ts (when T105 found a route) until T105 passes, and register it
- [x] T110 [P] [US2] Implement src/server/sources/glovo-kaufland/, glovo-billa/ and glovo-fantastico/ `index.server.ts` (where T106 found a route) until T106 passes, and register them
- [x] T111 [P] [US2] Implement src/server/sources/lidl-bg-offers/index.server.ts until T107 passes, and register it

### Store view

- [x] T112 [US2] Add to e2e/types.spec.ts, with the sample ZIP and the eBag fixture loaded: `collect.bg-government-file:` with a Sofia Store picked, "fresh milk 3%, 1 L" shows that Store's Shelf and Promo prices and "may need a card"; `price.online-labelled:` a Product only eBag sells shows its eBag price with `label-online`; `price.in-store-wins:` a Product with both a gov-file and an eBag price shows the gov-file price (done in e2e/prices.spec.ts on seeded rows, not the sample ZIP and the eBag fixture)
- [x] T113 [US2] Add the Store picker for BG to src/routes/types/$typeId.tsx (Sofia Stores of watched settlements, `storeId` passed to `getTypeComparison`) until T112 passes
- [ ] T114 [US2] Run the full local line; after deploy, run `kzp-file` live once (first run takes up to 14 ZIPs), then each online Source once, one at a time, reading each Run before the next
- [ ] T115 [US2] Independent Test of US2: open "fresh milk 3%, 1 L" for one Sofia Store on the live site, screenshot it, and compare with that Store's rows in the archived ZIP

**Checkpoint**: All four stories work.

---

## Phase 8: Polish and outcomes

- [ ] T116 Check the outcomes on live data and paste the rows: `outcome.uk-chains-covered` (Chains with a Price no older than 24 h), `outcome.uk-staples-priced` (share of the 50 most bought UK types with fresh Prices from 3 Chains; staples stand in until 002 has Purchases), `outcome.bg-file-every-day` (`kzp_file` has every published date), `outcome.stop-alert-same-day` (the T098 alert time); for `outcome.types-mostly-right`, write a 100-Product random sample with its types to a file and hand it to Viktor to check
- [ ] T117 [P] Update specs/001-prices/spec.md, plan.md and research.md with what the build taught (routes found or not by the probes, Co-op, eBag, Glovo, the Lidl `ians` join, the seed running in the migrate step), and add an ADR in docs/adr/ for any non-obvious reason, citing requirement IDs
- [ ] T118 [P] Update README.md and AGENTS.md: the worker, the sidecar, `bun run collect`, `(cd fetcher && uv run pytest)` in "Test locally first", and the live-run rule of one Source at a time
- [ ] T119 Run quickstart.md end to end and check that `bun run test 2>&1 | grep -c 'collect\.\|price\.\|type\.\|fresh\.'` counts a test for every acceptance scenario in spec.md

---

## Dependencies and execution order

### Phases

| Phase | Needs | Blocks |
|---|---|---|
| 1 Setup | nothing | 2 |
| 2 Foundational | 1 | every story |
| 3 Deploy path | 1 (images), 2 (worker entrypoint) | every live run: T061, T076, T080, T081, T089, T097, T098, T114, T115 |
| 4 US1 | 2 | 5 (uses the type and product pages) |
| 5 US3 | 4a | nothing |
| 6 US4 | 2, and 4 for live Sources | nothing |
| 7 US2 | 2, 4a (type page) | nothing |
| 8 Polish | all | |

### Within US1

4a, 4b and 4c can start together after Phase 2. In 4c the sidecar (T062, T063) comes before the Tesco, Sainsbury's, Waitrose and M&S fixture captures, which go through it. `lidl-gb` (T068, T073) needs no capture. The leaflet (T074) needs the sidecar's `/pdf/pages`. 4d needs Phase 3's chrome-service NetworkPolicy for its capture.

### Shared files, in order

- `src/server/db/schema.server.ts`: T014, T015, T016, T017, then T018.
- `drizzle/`: T018, then T019.
- `src/lib/query-keys.ts`: T021, then T088.
- `src/server/env.server.ts`: T022.
- `src/start.ts`: T094.
- `package.json`: T001.
- `.github/`: T037. `.woodpecker/`: T038.

## Parallel examples

```text
# Phase 2 tests, all at once:
T005 units.test.ts, T006 http.server.test.ts, T007 intervals.server.test.ts,
T008 run.server.test.ts, T009 status.server.test.ts, T010 query.server.test.ts,
T011 client.server.test.ts, T012 assign.server.test.ts, T013 seed.server.test.ts

# US1 uk-direct, one agent per Chain:
T052+T056 asda-algolia, T053+T057 iceland-algolia, T054+T058 aldi-search, T055+T059 morrisons-ws

# US1 uk-fingerprint after the sidecar:
T064+T069 tesco-xapi, T065+T070 sainsburys-api, T066+T071 waitrose-content, T067+T072 ms-plp, T068+T073 lidl-gb

# US2 online shops after the gov file:
T104+T108 tmarket-online, T105+T109 ebag, T106+T110 glovo-*, T107+T111 lidl-bg-offers
```

## Implementation strategy

1. MVP: Phases 1, 2, 3 and 4a with 4b (uk-direct). That gives a live type page with four UK Chains. Stop and run T081.
2. Add 4c (uk-fingerprint) and 4d (uk-browser) to reach 9 of 11 UK Chains.
3. US3, so wrong types can be fixed while UK data grows.
4. US4 before Sofia, so every live Source is watched before more are added.
5. US2, the Sofia phase.
6. Polish and the outcome checks.
