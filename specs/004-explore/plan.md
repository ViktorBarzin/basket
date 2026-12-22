# Implementation Plan: Explore prices

**Branch**: `004-explore` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-explore/spec.md`

## Summary

Explore lets a Shopper and an agent ask the same questions of Basket's Prices. Product types get a Category. A daily table, `chain_type_best`, holds each Chain's best unit price per Product type, with and without card prices; the Price index grid (Categories by Chains, cheapest marked, coverage shown, like-for-like totals) is summed from it per request. Every other question is a **View**: one zod schema in `src/lib/view.ts` that the `/explore` URL, the `/api/v1/query` body and the MCP tool input all parse, answered by one server function, `runView`, so the browser and an agent get identical rows. Prices, groups (count, min, median, max) and pivots are compiled to one SQL query each. CSV export streams in keyset batches. Agents use Authentik service-account JWTs through the app's existing `handleApi`, link to one Shopper with a one-time code, and reach Basket through `/api/v1` (OpenAPI 3.1 generated from the zod schemas), a stateless MCP endpoint at `/api/mcp`, or read-only SQL views in schema `agent`. A short guide, served at `/api/v1/guide.md` and shown on `/agents`, lists all of it with examples. Details: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.4.3.

**Primary Dependencies**: TanStack Start 1.169.1, Router 1.170 (zod 4 `validateSearch`, `stripSearchParams`), TanStack Query, Drizzle 0.45, zod 4.6 (`z.toJSONSchema` for OpenAPI and MCP), `@viktorbarzin/auth` (bearer JWT, `handleApi`), `@viktorbarzin/runtime` (`readJson`, `readQuery`, error envelope), `@viktorbarzin/realtime`, pg-boss 12 (001's worker). New: `@modelcontextprotocol/sdk` 1.32.3 (`McpServer`, `WebStandardStreamableHTTPServerTransport`), `echarts` 6 through `echarts/core`.

**Storage**: The shared CNPG Postgres database `basket` (001). New tables and views in [data-model.md](data-model.md). No Bucket use.

**Testing**: `bun test` with `TEST_DATABASE_URL` (unit, database, HTTP on the built server with `startMockAuthentik`, MCP through the SDK's client); Playwright e2e. Test names start with requirement or outcome IDs. The 10 set questions in [contracts/questions.md](contracts/questions.md) drive the equality and speed tests.

**Target Platform**: Kubernetes on the infra path (`modules/kubernetes/tanstack_app`), `basket.viktorbarzin.me`, invite only.

**Project Type**: Web application with 001's background worker, one repo.

**Performance Goals**: A filter change on a view of up to 100,000 Prices answers in under 1 s (outcome.explore-fast). The Index grid reads a few thousand rows per Country and day. `index.refresh` for one Country and day finishes in under 60 s.

**Constraints**: Connection budget (001 research R2): app pod 5, worker 3, migrate 1; the export takes a pool connection per 2,000-row batch, never for the whole download. Explore queries run under a 5 s statement timeout. The shared cluster uses the C locale, so text matching uses the `und-x-icu` collation (research R8). No new spend; no Claude calls in this area.

**Scale/Scope**: About 400,000 open Sofia Prices and 20,000 UK Prices (001 research R7); about 25 Chains, a few hundred Product types, 12 Categories; a handful of Shoppers and agents.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
|---|---|---|
| One default stack, shared plumbing in packages | Pass | Template stack. Identity, validation, errors and realtime come from the `@viktorbarzin/*` packages; the MCP SDK and ECharts are libraries inside the app, not new services. |
| Server-only code in `*.server.ts` | Pass | `runView`, SQL, the registry, MCP and Shopper resolution live in `src/server/**/*.server.ts`. `src/lib/view.ts`, `explore-rows.ts` and `csv.ts` are pure and hold no server imports. |
| Server functions for the UI, `/api` for everyone else | Pass | The UI calls `runViewFn` and the other server functions ([contracts/ui.md](contracts/ui.md)). Agents call `/api/v1` and `/api/mcp` with zod schemas and `appAuth.handleApi` ([contracts/api-v1.md](contracts/api-v1.md), [contracts/mcp.md](contracts/mcp.md)). The browser's CSV download uses `/api/v1/export.csv`, since a stream cannot go through a server function (002 uses `/api` for the same reason). |
| Every change is additive across one deploy | Pass | New tables, a new column with a default, new indexes, a new SQL function and schema. No server function is renamed or removed. |
| Writes notify inside their transaction | Pass | `moveTypeCategory` and `index.refresh` publish to `null` (shared data); agent links publish to the owner's `sub`. Explore keys sit under `priceKeys.all`, so 001's Price writes refresh open views. |
| One codebase for Cloud and the infra path | Pass, with a stated limit | No new env reads. On Cloud, bearer tokens are refused by `createCloudAuth`, so `/api/v1` and `/api/mcp` work there only from a signed-in browser, and the `agent` SQL role exists only on the infra path. Basket deploys on the infra path. |

Post-design re-check: still passes; nothing goes in Complexity Tracking.

## Project Structure

### Documentation (this feature)

```text
specs/004-explore/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── view.md          # the View schema, normalisation, answers, errors
│   ├── api-v1.md        # /api/v1 routes and the OpenAPI document
│   ├── mcp.md           # /api/mcp tools and mounting
│   ├── sql-views.md     # schema agent and its role
│   ├── ui.md            # pages, server functions, test ids
│   ├── questions.md     # the 10 set questions
│   └── agent-guide.md   # outline of the guide
└── tasks.md             # /speckit-tasks, not created here
```

### Source Code (repository root)

```text
src/
├── lib/
│   ├── view.ts                       # ViewSchema, parseViewLenient, normaliseView, chain keys
│   ├── explore-rows.ts               # PriceIndexRow, PriceRow, GroupRow, PivotCell schemas
│   ├── price-index.ts                # pure R2 arithmetic over type values (unit-tested by hand example)
│   ├── csv.ts                        # RFC 4180 encoder
│   └── query-keys.ts                 # + exploreKeys, indexKeys, categoryKeys, agentKeys
├── content/
│   └── agent-guide.md                # outline only; the guide is docs/agents.md, imported with ?raw
├── server/
│   ├── db/schema.server.ts           # + category, category_move, chain_type_best, agent_link, agent_link_code
│   ├── explore/
│   │   ├── run-view.server.ts        # runView: dispatch by show, emptiedBy, timeout
│   │   ├── prices-sql.server.ts      # View to SQL for prices, groups, pivot; keyset cursor
│   │   ├── index.server.ts           # grid rows from chain_type_best or live type_best
│   │   ├── refresh.server.ts         # index.refresh job body and its 00:30 schedules
│   │   ├── search.server.ts          # ICU-collated search
│   │   ├── history.server.ts         # per-Chain daily best unit price for a type
│   │   └── export.server.ts          # streamed CSV
│   ├── agent/
│   │   ├── shopper.server.ts         # resolveShopper, link codes
│   │   ├── registry.server.ts        # every /api/v1 route: schemas, summaries, examples
│   │   ├── openapi.server.ts         # OpenAPI 3.1 from the registry
│   │   └── mcp.server.ts             # buildMcpServer(shopper)
│   ├── explore.functions.ts          # runViewFn, searchCatalog, getCatalog, getTypeHistory
│   ├── categories.functions.ts       # listCategories, moveTypeCategory
│   └── agents.functions.ts           # createAgentLinkCode, listAgentLinks, unlinkAgent
├── routes/
│   ├── explore.tsx                   # validateSearch: ViewSchema; tabs Index, Prices, Groups, Pivot
│   ├── categories.tsx
│   ├── agents.tsx
│   ├── types/$typeId.tsx             # 001 page + Category + history chart
│   └── api/
│       ├── mcp.ts
│       └── v1/
│           ├── openapi[.]json.ts, guide[.]md.ts, me.ts, agent-link.ts, catalog.ts,
│           ├── search.ts, query.ts, export[.]csv.ts, due.ts, split.ts
│           └── types/$slug.ts
├── components/
│   ├── explore/                      # filter bar, index grid, price table, groups, pivot, agent-call dialog
│   └── charts/echarts.ts             # tree-shaken ECharts setup (wealth's pattern)
├── entrypoints/worker.ts             # 001's worker; startJobs also starts index.refresh
└── test/
    ├── explore-data.ts               # builds the fixture day and the 400,000-Price set
    └── questions.ts                  # the 10 Views from contracts/questions.md
drizzle/                              # generated migrations; SQL for type_best and schema agent
data/kzp-categories.json, data/uk-staples.json   # + category slug per type (001's files)
```

**Structure Decision**: The template's single-project layout, as 001. Explore's query code sits in `src/server/explore/` and the agent surfaces in `src/server/agent/`, so the three surfaces visibly share one `runView`. Routes with a dot in the path use TanStack's `[.]` escape.

## Delivery order

Each step ends with its tests passing.

1. Category: table, seed, column, `category_move`, `/categories`, type page Category.
2. View: `ViewSchema`, `normaliseView`, `runView` for `prices`, `groups`, `pivot`, `emptiedBy`; `/explore` Prices, Groups and Pivot tabs with the View in the URL.
3. Index: `type_best`, `chain_type_best`, `index.refresh` in the worker, the grid with coverage, like-for-like and cards.
4. Search on `/types`; the type page history chart.
5. CSV export.
6. Agent access: `resolveShopper`, link codes, `/agents`, the `/api/v1` routes, the registry and `openapi.json`.
7. MCP at `/api/mcp`.
8. Schema `agent` and its grants.
9. The guide; the 10-question equality tests across the three surfaces; the speed test on the 400,000-Price set.

## Changes to other areas

| Area | Change | Why |
|---|---|---|
| 001 `data/*.json` seeds | each type gets a `category` slug | category.every-type-has-one |
| 001 `contracts/claude-calls.md`, `types.assign` | `new_type` gains `category` (a slug from the list in the prompt) | new types land in a Category |
| 001 `metrics/gauges.server.ts`, rule group `Basket` | gauge `basket_index_last_refresh_timestamp_seconds{country}`; alert `BasketIndexStale` when older than 26 h | a stopped refresh would freeze the grid without a sign |
| 003 `buildSplit`, behind `getSplit` | split into `computeSplit` (no writes) and the snapshot write | `/api/v1/split` and `get_split` read without writing |
| 002 `getDueList` | its body lives in `src/server/due/list.server.ts` (002 T056), so `/api/v1/due` calls it | same answer for UI and agents |

## Infra changes (infra repo, Terraform, Viktor's stacks)

| Change | Where |
|---|---|
| `agents_group = "Basket Agents"`; `grant_types = ["authorization_code", "client_credentials"]` | `stacks/basket/` `module "app"` (tanstack_app) |
| One service account per agent in `Basket Agents` (first: Viktor's homelab agents), app-password token in Vault `secret/basket-agents` | `stacks/authentik` |
| Role `basket_agent_ro` (LOGIN, connection limit 2, read-only default, 15 s statement timeout), URL in Vault `secret/basket` `agent_ro_url`; database `connection_limit` 10 to 12 | `stacks/dbaas`, `stacks/vault` |
| `BasketIndexStale` in rule group `Basket` | `stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl` |

## Complexity Tracking

None. No principle is broken.
