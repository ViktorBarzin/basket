# Research: Explore prices

Phase 0 for `specs/004-explore/spec.md`. Read: the spec, `GLOSSARY.md`, the constitution, `AGENTS.md`, app-kit `docs/stack.md`, `specs/001-prices` (canonical data model, research R2, R7, R8, R11), `specs/002-receipts` and `specs/003-split` contracts, `@viktorbarzin/auth` 1.1.1 (README and `dist/*.d.ts`), the published `@modelcontextprotocol/sdk` 1.32.3 package (types and examples), zod 4.6.7, the TanStack Router search-params skill, infra `modules/kubernetes/tanstack_app`, cloud `specs/002-app-sign-in/research.md` R3, and the live CNPG cluster's locale settings (read only). Context7 was over its monthly quota on 2026-12-21, so library facts below come from the installed or published package files. Each section is Decision, Rationale, Alternatives.

## R1. Category

**Decision**: A `category` table with about 12 seeded rows (dairy and eggs, bakery, meat and fish, fruit and vegetables, drinks, pantry, frozen, snacks and sweets, household, personal care, baby, other), each with an English and a Bulgarian name and a sort order. `product_type.category_id` is NOT NULL with a default of the seeded `other` row's fixed id, so any code that inserts a Product type without a Category still writes a valid row. The two seed files of 001 (`data/kzp-categories.json`, `data/uk-staples.json`) gain a `category` slug per type. A new type from `types.assign` gets `category` in its answer (one more field in 001's `new_type`). A Shopper moves a type between Categories; the move is shared (category.every-type-has-one) and audited in `category_move`.

**Rationale**: 001 has no Category; `kzp_category` is the government's number for one Product type, not a group. A fixed-id default keeps every Product type in exactly one Category with no window where the column is null. Twelve groups match how the UK Chains and the КЗП list group food; the list is data, so a Shopper or a later migration can add one.

**Alternatives**: Categories as a text column on `product_type` (no Bulgarian name, no rename in one place). Many-to-many tags (breaks "exactly one").

## R2. Price index: what is summed

**Decision**: For one Country, day D, Category K, a set of ranked Chains and a card choice:

1. **Type value** for Chain c and Product type t: the lowest unit price among c's current Prices on D (001's `current_price(D, D)` and comparison pick, so stale Prices are out and In-store wins) for Products of type t inside t's size band, times t's **reference quantity**, the band midpoint `(band_min + band_max) / 2` in kg, L or pieces.
2. **Kinds**: Shelf and Promo always. A Card price, and a Promo price with `may_include_card`, count only when the view has "my cards" on and the Shopper holds that Chain's Loyalty card. With cards off, a gov-file Product falls back to its Shelf price.
3. **Coverage** of c in K: the number of K's types c has a value for, out of K's types that have a value at any Chain in the Country on D.
4. **Ranked Chains**: those in the view's Chains whose coverage is at least the view's `minCoverage` (default 0.5). Chains under it are shown with their coverage and no rank.
5. **Shared types**: the types every ranked Chain has a value for. The index of c is the sum of its type values over the shared types (index.like-for-like). Ranked by index, lowest first; the cheapest is marked. While fewer than 3 types are shared and more than one Chain is ranked, the lowest-coverage ranked Chain drops out (on a tie, the one whose removal keeps the most shared types), so one weak Chain cannot unrank the rest. With fewer than 3 shared types the Category has no ranking and says so. With one ranked Chain left, it gets its total and no rank, and the row says it is the only Chain with enough data.
6. **Store scope**: the view's Stores when it names any; otherwise every Store of the Chain in the Country. Per type, the cheapest Store in scope wins.

**Rationale**: The glossary defines the Price index as a total for a fixed set of Product types. Unit price times a fixed reference quantity makes a 1 pint and a 4 pint bottle count the same, and makes the total read as money ("£14.20 for these 9 dairy items"). The coverage threshold stops one Chain with three dairy types from shrinking everyone's shared set to three. Cards off must mean "a price anyone pays", so card-folded gov promos are left out there.

**Alternatives**: Average of per-type ranks (no money figure, hides size of gaps). Geometric mean of price ratios to the cheapest Chain (fair across types, but Shoppers cannot check it by hand, which the spec's independent test asks for). Intersection over every Chain in the Country (one small Chain empties the set).

## R3. Index storage: one SQL function, materialised per day

**Decision**: One SQL function `type_best(country, day, store_ids uuid[])` returns per Chain and Product type the best unit price with cards off and with cards on, and the Product and Price behind each. A table `chain_type_best` holds its output for every Country and day with `store_ids = null`. A pg-boss job `index.refresh` (singleton key `country:day`) rebuilds one Country and day in one transaction (delete, insert from the function) and publishes `indexKeys.all` to `null`. It is queued for today when a Run ends `ok`, and by a schedule at 00:30 in each Country's time zone, since a day change can make Prices stale with no new Run. A Category move queues nothing: the grid joins each type's Category when it reads, so a move shows at once. Past days are not backfilled: `type_best` reads `current_price`, which holds open Prices only, so a past day computed today would be wrong. A day with no stored rows falls back to the latest day before it, as below. The grid aggregates `chain_type_best` per request, applying R2 steps 2 to 5. A view with Stores calls `type_best` live instead. When the asked day has no rows yet (a refresh has not run), the grid uses the latest computed day before it and says "as of <day>"; `PriceIndexRow.day` carries that day.

**Rationale**: The grid needs a few thousand rows per Country and day (about 25 Chains by a few hundred types), so the per-request aggregation is cheap; the expensive part, picking the best Price per Chain and type out of about 400,000 open Sofia Prices (001 research R7), runs once per refresh. Storing both card variants lets every Shopper's cards apply at read time. One function behind both paths means the live and stored answers cannot drift; a test compares them.

**Alternatives**: A Postgres materialized view (`REFRESH` rebuilds every day, not one). Computing the index live every time (scans all open BG Prices per page load). Storing finished indexes (the cards toggle and Chain filter would need every combination).

## R4. Explore queries: one View, compiled to SQL

**Decision**: A **View** is one zod object in `src/lib/view.ts` (contracts/view.md). The browser's search params, the `/api/v1/query` body and the MCP tool input all parse with it, and one server function, `runView(db, shopper, view)`, answers all three. `show` picks the answer shape:

| show | rows are | built from |
|---|---|---|
| `index` | one per Category and Chain | `chain_type_best` (R3) |
| `prices` | one per Price | `price` and its joins |
| `groups` | one per group | the `prices` query, grouped |
| `pivot` | one per row value and column value | the `prices` query, grouped by two fields |

- Rows, not layout, are the answer. The UI lays index and pivot rows out as a grid; agents get the same rows (agent.same-queries, outcome.agent-matches-ui).
- `when` is `"current"` (default: 001's current Prices today) or `{from, to}`, which selects Price intervals that overlap the range. Each interval is one row, never one row per day.
- Groups give count, min, median (`percentile_cont(0.5)`) and max unit price. Unit price is per kg, per L or per piece, so `unit` is always the last group key. A pivot cell with more than one unit gives a count and no price.
- `normaliseView` applies the fixed rules before any query: more than one Country in scope makes `country` the first group key, the first pivot row key and the first sort key (explore.no-cross-country-sums); `show: "index"` needs one Country. The normalised View is returned with every answer and written back to the URL.
- An empty answer says which filter emptied it: the server counts rows with filters added one at a time in a fixed order (country, when, chains, stores, categories, types, brands, kinds, sources, q) and names the first one that takes the count to zero. This runs only when the answer is empty, at most 10 `count(*)` queries.
- Every Explore query runs with `SET LOCAL statement_timeout = '5s'`. A view that hits it answers `view_too_large` with a hint to narrow it.
- Paging: `prices` pages by keyset on the sort columns plus the Price id; `groups` and `pivot` by offset. Both return an opaque `nextCursor`. Page size 1 to 500, default 100.

**Rationale**: One schema and one function are the cheapest way to make "the agent's rows equal the browser's rows" true by construction, and a test can check it on the 10 set questions. SQL does the grouping because a 100,000-Price view must answer in under a second, and moving rows to Bun to group them would not.

**Alternatives**: A generic query language for agents, such as SQL over HTTP (the read-only views cover that, R12). Separate API shapes per question (drifts from the UI). Cube or another OLAP layer (a new service for a few hundred thousand rows).

## R5. Speed on 100,000 Prices

**Decision**: No extra copy of current Prices at first. Indexes added by 004: `product(product_type_id)`, `product_type(category_id)`, `price(product_id) where seen_to is null` (open rows), `price(seen_from, seen_to)`. A test data builder in `src/test/explore-data.ts` makes 400,000 open BG Prices and 20,000 UK Prices in the test database; the outcome.explore-fast test times the 10 set questions and a 100,000-row grouped view and requires each under 1 s. If that fails, the next step is an UNLOGGED table of today's current Prices rebuilt by `index.refresh` (no WAL on the shared cluster, rebuilt after a failover).

**Built (review round 3)**: Reading `price_status` for both Countries cost every View a pass over all 420,000 open Prices, and a 100,000-Price grouped View took 1.25 s. The View SQL now works out the same flags inline for its own rows, and a test checks that they equal `price_status` on edge rows. On the in-RAM test database the 10 questions take 10 to 800 ms and the 100,000-Price grouped View about 850 ms, with the suspect median (explore.suspect-prices) included. Group statistics use float8 unit prices, rounded to 2 places. The UNLOGGED table stays the next step if production runs slower.

**Rationale**: Sofia holds about 400,000 open Prices (001 research R7), the UK about 20,000. A view filtered by Country and Category or Chain reads tens of thousands, which Postgres groups in well under a second with these indexes. A second copy costs a refresh path and staleness rules; measure first.

**Alternatives**: Materialise all current Prices now (WAL and complexity before a measured need). DuckDB in the pod (a second query engine and memory per pod).

## R6. The View in the link

**Decision**: `/explore` uses `validateSearch` with the View schema (TanStack Router 1.170 takes a zod 4 schema directly; zod 4 uses `.catch()`, not the zod adapter's `fallback()`), and `stripSearchParams(viewDefaults)` keeps defaults out of the URL. Router's default JSON search encoding carries arrays and objects. The page parses leniently: a bad key falls back to its default and the page says which part of the link it ignored. `/api/v1/query` and MCP parse strictly and answer 400 with the zod issue. `/api/v1/query` also takes `{link}`, an Explore URL, parsed with Router's own `parseSearch` and then the strict schema, so an agent can replay a link a Shopper pasted.

**Rationale**: explore.view-in-link and scenario 2 need the whole View in the URL. Lenient parsing keeps an old link working after a field is added; strict parsing tells an agent exactly what it got wrong.

**Alternatives**: Short stored view ids (a write per view, and a link that depends on a row). A custom compact encoding (Router's JSON encoding already round-trips the schema).

## R7. CSV export, streamed

**Decision**: `GET /api/v1/export.csv?view=<json>` answers a `ReadableStream`. For `show: "prices"` it runs the same keyset query in batches of 2,000 rows, taking a pool connection per batch and releasing it, until the view ends; `groups`, `pivot` and `index` are small and go in one query. Columns are the row schema's fields in order, with money as decimal currency and the currency code in its own column. A 15-line RFC 4180 encoder lives in `src/lib/csv.ts`. The browser's "Export" link uses the same route with the session cookie.

**Rationale**: explore.export and the edge case "the export streams". Keyset batches stream any size with no driver-specific cursor and hold a pool connection for milliseconds at a time, which keeps the pod within its 4-connection pool. One row schema for the table, the API and the CSV makes "same rows" checkable.

**Alternatives**: A server-side cursor on one connection (holds one of 4 pool connections for the whole download). Building the file in memory (breaks on a year of Prices).

## R8. Search in Bulgarian and English

**Decision**: Search Product names, brands and Product type names (both languages) with `lower(x COLLATE "und-x-icu") LIKE '%' || lower($q COLLATE "und-x-icu") || '%'`, ranked by prefix match, then position, then length. No trigram index at first; about 80,000 Products scan in tens of milliseconds.

**Rationale**: The shared CNPG databases use the C locale (checked 2026-12-21: `datctype = C` for `postgres` and `wrongmove`), where `lower('МЛЯКО')` returns `МЛЯКО`. With the ICU collation the same call returns `мляко`, and `und-x-icu` exists on the cluster (both checked read only). `pg_trgm` takes word characters from the database's C ctype, so a trigram index would not help Cyrillic. The local test server's databases use `en_US.utf8`, and `@viktorbarzin/pg`'s test helper runs a plain `create database`, so the search tests make their own database with `LOCALE 'C' TEMPLATE template0` through the admin URL; otherwise they would pass locally and fail live.

**Alternatives**: A lower-cased `search_text` column written by the app (every Product write path in 001 would have to set it). Full-text search with a Bulgarian dictionary (Postgres ships none).

## R9. Agent tokens and whose data they see

**Decision**:
- Agents use Authentik service accounts in a new **Basket Agents** group (tanstack_app `agents_group = "Basket Agents"`). Each gets a JWT with the `client_credentials` grant, sending `username` and the account's app-password token (Authentik's documented service-account flow, as cloud `specs/002-app-sign-in/research.md` R3 uses). The module adds `client_credentials` to `grant_types`. Authentik checks the application's group bindings before it issues a token, and `@viktorbarzin/auth` checks issuer, audience (the app's client id), RS256 and expiry, then membership through the agents group. Tokens last 15 minutes (module default); agents fetch a new one per session. For Claude Code, the guide shows an MCP server entry whose header comes from a small command that fetches the token.
- A token resolves to a user with `via: "token"`. **Agent links** map an agent's `sub` to one Shopper: the Shopper makes a one-time link code on `/agents` (8 characters, 10 minutes, stored hashed), and the agent sends it once to `POST /api/v1/agent-link`. `resolveShopper(user)` returns the linked Shopper's `sub`, or the caller's own `sub` when there is no link. Per-Shopper reads (Due list, Split, "my cards") use that `sub`; an unlinked agent sees shared data only, and per-Shopper tools answer `agent_not_linked` with the steps to link. The Shopper sees and removes links on `/agents`.
- All agent routes are read only, except the link call.

**Rationale**: agent.token-required says tokens come from Basket's sign-in; the auth package already verifies Authentik JWTs on `/api` and counts the agents group as members, so no new token system is built. A service account has its own `sub`, so something must say which Shopper it acts for (agent.token-required, "sees only what its Shopper may see"). A link code needs the Shopper's own session to create, so no agent can attach itself to someone else's data, and no infra apply is needed per Shopper.

**Risk, checked at build with one token request against Viktor's Authentik**: whether the confidential `basket` provider issues a `client_credentials` token without the client secret. If it asks for the secret, the build stops and asks Viktor (options: a public client for Basket as Cloud uses, or a second audience in `API_TOKEN_AUDIENCES`).

**Alternatives**: Basket-issued API keys (a second token system; the spec says the app's sign-in). One service account per Shopper mapped in Terraform (an infra apply per Shopper). Mapping by username convention (`svc-basket-<user>`, guessable and fragile).

## R10. `/api/v1` and its machine-readable description

**Decision**: Server routes under `src/routes/api/v1/`, each through `appAuth.handleApi` with `readJson` or `readQuery` and a zod schema. One table, `src/server/agent/registry.server.ts`, lists every route (method, path, summary, input schema, output schema, example). `GET /api/v1/openapi.json` builds an OpenAPI 3.1 document from that table with zod 4's own `z.toJSONSchema(schema, { io: "input" })` for inputs and `{ io: "output" }` for outputs (OpenAPI 3.1 uses JSON Schema 2020-12, zod's default target). `openapi.json` and `guide.md` need no token: they hold no data and let a cold agent learn the interface before it has one. A test walks `src/routeTree.gen.ts` and fails if an `/api/v1` route is missing from the table; another parses each route's real answer with its output schema.

**Rationale**: agent.self-describing. Built-in `toJSONSchema` adds no dependency. A registry checked against the route tree cannot fall behind the code. View schemas therefore avoid `.transform()`, which JSON Schema cannot express; normalisation is a separate function.

**Alternatives**: `zod-openapi` or `@asteasolutions/zod-to-openapi` (a dependency for what 60 lines do). Hand-written OpenAPI (drifts).

## R11. MCP at `/api/mcp`

**Decision**: `@modelcontextprotocol/sdk` 1.32.3 (latest on 2026-12-21; accepts zod `^3.25 || ^4.0`). The server route `src/routes/api/mcp.ts` handles POST, GET and DELETE: inside `appAuth.handleApi` it resolves the Shopper, builds a new `McpServer` with the tools bound to that Shopper, connects a new `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`, and returns `transport.handleRequest(request)`. That is the SDK's stateless mode with Web-standard `Request` and `Response`, the same shape as its Hono example, so it fits a Start server route on Bun with no Node adapter. Tools use `registerTool` with `inputSchema` and `outputSchema` from the same zod schemas as `/api/v1`, return `structuredContent` plus the JSON as text, and carry `annotations: { readOnlyHint: true }`. Tools: `search_products`, `query_prices`, `get_price_index`, `get_due_list`, `get_split`, and `get_catalog` (Chains, Categories, Sources and kinds with their keys, so a cold agent can fill filters without guessing). The server's `instructions` point to `/api/v1/guide.md`.

**Rationale**: agent.tools. Stateless means no session state in memory, which the constitution forbids across pods, and JSON answers avoid SSE streams for calls that finish in under a second. CSRF does not block it: `@viktorbarzin/auth` exempts requests that carry a bearer token. A per-request server keeps the Shopper binding out of shared state.

**Alternatives**: A separate MCP service in front of `/api/v1` (another deploy and a second auth path). Stateful sessions (in-memory state, sticky routing). Mounting under `/api/v1/mcp` (the brief fixes `/api/mcp`).

## R12. Read-only SQL views

**Decision**: A schema `agent` with views over shared data only: `countries`, `chains`, `stores`, `sources`, `categories`, `product_types`, `products`, `prices` (with unit price, `online`, `stale` as of today), `current_prices`, and `price_index_inputs` (`chain_type_best`). Views leave out columns that name a Shopper or a Receipt (`store.added_by_sub`, `price.receipt_line_id`, `run_id`, `product.raw`). The app's migration creates the schema and views and grants `USAGE` and `SELECT` to role `basket_agent_ro` only if that role exists (a `DO` block), so the migration works with or without the role. Infra creates `basket_agent_ro` in `stacks/dbaas` (LOGIN, `CONNECTION LIMIT 2`, `default_transaction_read_only = on`, `statement_timeout = 15s`, no rights on `public`) with its URL in Vault `secret/basket` `agent_ro_url`, and raises Basket's database `connection_limit` from 10 to 12.

**Rationale**: agent.read-only-sql. Views run with their owner's rights, so the role reads only what the views show. Per-Shopper tables stay out, which keeps agent.token-required true for SQL users too. The app role cannot create login roles on the shared cluster, so the role belongs in infra.

**Alternatives**: Grant SELECT on base tables (exposes Receipts and Shopper ids). Row-level security per Shopper (no per-Shopper data is exposed, so nothing to secure by row).

## R13. Price history chart on the Product type page

**Decision**: Plain SVG in `src/components/explore/type-history-chart.tsx`, with no chart library. One step line per Chain: the lowest unit price inside the size band each day over the last 90 days (a `generate_series` over days joined to overlapping Price intervals), dashed where only stale Prices exist. A legend, end labels, a crosshair with a tooltip of every Chain's price that day, and a table view. Series colours come from the `dataviz` reference palette in fixed order, keyed by the Chain's place in a stable order; a ninth Chain and later are grey.

**Rationale**: explore.product-type-page. The first draft chose ECharts 6, as `wealth` uses it. At build time the chart is one line chart on one page, and the SVG is about 300 lines with no dependency and nothing to lazy-load, so ECharts was not added. Step lines match interval data.

**Alternatives**: ECharts 6 through `echarts/core` (the first draft; a new dependency for one chart). Recharts (used in two older frontends; a second library on the same stack).

## R14. The agent guide

**Decision**: One Markdown file, `docs/agents.md`, imported with Vite's `?raw`. It is served as `GET /api/v1/guide.md` (no token, `text/markdown`), shown on `/agents` below the link-code controls, and named in OpenAPI `info.description` and the MCP `instructions`. Its outline is in `contracts/agent-guide.md`: how to get a token and link it, each `/api/v1` route, each MCP tool and each SQL view, with one worked example each.

**Rationale**: agent.guide. One source for humans and agents; a test checks that every route in the registry, every MCP tool and every `agent` view is named in it.

**Alternatives**: A docs site (another deploy). Only the OpenAPI file (agents need the token steps and worked examples).

## R15. Testing

**Decision**: Test names start with requirement or outcome IDs. Unit tests for `normaliseView`, the index arithmetic (a hand-worked dairy example from the spec's independent test), the CSV encoder and the search ranking. Database tests with the R5 data builder (search tests in their own C-locale database, R8): `type_best` live equals `chain_type_best`; the 10 set questions (contracts/questions.md) answer the same rows from the server function, `/api/v1/query` and the MCP `query_prices` or `get_price_index` tool (outcome.agent-matches-ui). HTTP tests on the built server: 401 without a token, a mock-Authentik JWT accepted, `agent_not_linked`, the link flow, OpenAPI completeness, MCP `tools/list`. Playwright: the grid with the cheapest Chain marked, filter to URL and back, a link opened in a second context, the export's rows equal the table's, the type page chart. outcome.agent-answers-cold and outcome.any-question-one-view are checked by hand at the end (quickstart.md), with a blind agent through claude-agent-service.

**Rationale**: Each acceptance scenario gets a named test; equality across the three surfaces is the core claim of this area and is tested directly.

**Alternatives**: Snapshot tests of API JSON (would pass while the UI and API drift).
