# Implementation Plan: Prices

**Branch**: `001-prices` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-prices/spec.md`

## Summary

Basket collects a daily Price for each Product it can see, from UK Chains' own website endpoints (London first) and from the Bulgarian government's daily file and online shops (Sofia second). A pg-boss worker runs one adapter per Source under a shared run engine that makes one attempt per item, stops a Source at its first 401, 403 or 429, and records each Run. Prices are stored as change intervals, so the full history stays small. Claude, through Viktor's claude-agent-service, assigns new Products to Basket's own Product types in batches; a Shopper's correction always wins. Requests that need Chrome's TLS fingerprint (Tesco, Waitrose, M&S, Lidl UK) go through a small curl_cffi sidecar in the worker pod; Ocado and Sainsbury's go through the cluster's chrome-service. Lidl is a Chain in both Countries: in the UK from lidl.co.uk's product data, with the weekly leaflets as the fallback, and in Bulgaria from the government file plus lidl.bg's weekly offers. Source status is exported as Prometheus gauges, and a `Basket` rule group alerts Viktor the day a Source stops. Details: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.4.3 (app and worker); Python 3.13 for the fetch sidecar only.

**Primary Dependencies**: TanStack Start 1.169.1, TanStack Router and Query, Drizzle 0.45 (bun-sql), `@viktorbarzin/*` packages, pg-boss 12, zod 4, `fflate` (ZIP), `csv-parse` (CSV), `playwright-core` (`connectOverCDP` to chrome-service, Ocado and Sainsbury's); sidecar: `curl_cffi`, `pypdfium2`.

**Storage**: Shared CNPG Postgres, database `basket` (tables in [data-model.md](data-model.md)); Garage bucket `basket` for the gov ZIP archive and leaflet PDFs (research R14).

**Testing**: `bun test` with fixture transports and `TEST_DATABASE_URL`; Playwright e2e; pytest for the sidecar. Each acceptance scenario's test name starts with its requirement ID.

**Target Platform**: Kubernetes on the infra path (`modules/kubernetes/tanstack_app`), namespace `basket`, `basket.viktorbarzin.me`, Authentik sign-in with `signup_mode = "request"`.

**Project Type**: Web application with a background worker, one repo, one image plus the sidecar image.

**Performance Goals**: A type comparison answers in under 500 ms. A UK source run finishes in under 15 minutes (about 200 requests at 1 to 3 s). The gov file loads in under 20 minutes.

**Constraints**: Connection budget 10 (research R2). One attempt per item per run; no retries. No new spend: Claude through claude-agent-service only. The gov ZIP is archived before it is parsed.

**Scale/Scope**: 11 UK Chains and about 15 Bulgarian Chains; about 9,500 Bulgarian Stores, of which Sofia's ~25% get Prices; about 60,000 Bulgarian and 20,000 UK Products in the first months; a few hundred Product types; invited Shoppers only.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
|---|---|---|
| One default stack, shared plumbing in packages | Pass, one justified exception | App and worker are the template on Bun. The curl_cffi sidecar is Python (Complexity Tracking). |
| Server-only code in `*.server.ts` | Pass | Sources, run engine, Claude client and queries live in `src/server/**/*.server.ts`; pages import only `*.functions.ts`. |
| Server functions for the UI, `/api` for everyone else | Pass | All UI calls are server functions ([contracts/ui.md](contracts/ui.md)); this area has no outside caller, so no `/api` route. |
| Every change is additive across one deploy | Pass | New tables only; the `items` example is dropped in a later migration, as AGENTS.md "Replacing the example" says. |
| Writes notify inside their transaction | Pass | Run writes and type moves publish `priceKeys`, `typeKeys`, `sourceKeys` to `null` (shared data) inside their transaction. |
| One codebase for Cloud and the infra path | Pass | Only `env.server.ts` reads env (`CLAUDE_AGENT_URL`, `CLAUDE_AGENT_TOKEN`, `FETCH_SIDECAR_URL`, `CHROME_CDP_URL`, `LONDON_PROXY_URL`, `JOB_POOL_MAX`); state is in Postgres and the Bucket. Without the sidecar or CDP URL, those sources end `failed` with `transport_unavailable`. |

Post-design re-check: still passes; the only exception is the sidecar below.

## Project Structure

### Documentation (this feature)

```text
specs/001-prices/
├── plan.md
├── research.md
├── data-model.md        # canonical model, referenced by 002 and 003
├── quickstart.md
├── contracts/
│   ├── ui.md
│   ├── source-adapter.md
│   ├── fetch-sidecar.md
│   ├── claude-calls.md
│   └── metrics-and-alerts.md
└── tasks.md             # /speckit-tasks, not created here
```

### Source Code (repository root)

```text
src/
├── entrypoints/
│   ├── migrate.ts                 # exists
│   ├── worker.ts                  # pg-boss: schedules, collect.*, types.assign, kzp.backfill
│   └── collect.ts                 # one run by hand: --source, --fixtures, --zip
├── server/
│   ├── db/schema.server.ts        # data-model.md tables
│   ├── env.server.ts              # new settings above
│   ├── claude/client.server.ts    # chat completions client, zod-parsed answers
│   ├── collect/
│   │   ├── run.server.ts          # run engine: budget, stop on 401/403/429, Run record
│   │   ├── http.server.ts         # SourceHttp over direct, sidecar or CDP transports
│   │   ├── fixture-transport.server.ts
│   │   ├── intervals.server.ts    # open and close Price intervals
│   │   └── active-types.server.ts
│   ├── sources/<slug>/            # one adapter each, with fixtures/ and tests
│   │   # asda-algolia, iceland-algolia, aldi-search, morrisons-ws, tesco-xapi,
│   │   # sainsburys-cdp, waitrose-content, ms-plp, ocado-cdp, lidl-gb,
│   │   # lidl-gb-leaflet (fallback), kzp-file; Sofia phase: tmarket-online,
│   │   # ebag, glovo-kaufland, glovo-billa, glovo-fantastico, lidl-bg-offers
│   ├── types/assign.server.ts     # types.assign job
│   ├── prices/query.server.ts     # current_price, comparison pick, leaflet fallback, unit price, size band
│   ├── prices.functions.ts        # contracts/ui.md
│   └── metrics/gauges.server.ts   # basket_source_* gauges
├── lib/
│   ├── units.ts                   # pure: unit price, size band, pints to ml
│   └── query-keys.ts              # typeKeys, priceKeys, sourceKeys
└── routes/
    ├── types/index.tsx, types/$typeId.tsx
    ├── products/$productId.tsx
    └── sources.tsx
data/
├── kzp-categories.json            # 101 seeded types with bands, names in bg and en
└── uk-staples.json                # about 60 UK staple types with search terms
fetcher/                           # Python sidecar: app.py, tests/, pyproject.toml, Dockerfile
.github/workflows/build.yml        # adds the basket-fetch image job
.woodpecker/deploy.yml             # also sets the worker and sidecar images
```

**Structure Decision**: The template's single-project layout, with sources as self-contained adapter folders under `src/server/sources/` so each can be added, tested and switched off alone. Seed data lives in `data/` as committed JSON loaded by a migration.

## Delivery order

1. Run engine, schema, fixture transport, unit and band functions, the comparison query with the leaflet rule, the type page (UK, fixtures only).
2. Direct UK sources: Asda, Aldi, Iceland, Morrisons. Live run, one source at a time.
3. Sidecar and the Akamai sources: Tesco, Sainsbury's, Waitrose, then M&S; then Lidl UK from lidl.co.uk's product data over the same sidecar, and the Lidl UK leaflets as the fallback, which need the sidecar's PDF text.
4. Ocado over chrome-service; the Co-op probe.
5. Gauges, the `Basket` alert group and `/sources`.
6. Sofia: gov file with archive and backfill, then T Market, eBag, Glovo, then lidl.bg's weekly offers.

## Infra changes (infra repo, Terraform, Viktor's stacks)

| Change | Where |
|---|---|
| Database `basket = { connection_limit = 10 }` and its rotating role | `stacks/dbaas/modules/dbaas/app_databases.tf`, `stacks/vault/app_db_roles.tf` |
| Vault `secret/basket`: `better_auth_secret`, `oidc_client_id`, `oidc_client_secret`, `claude_agent_token` | Vault KV |
| Bucket `basket = { namespace = "basket", quota_gib = 20, key_version = 1 }` | `stacks/garage/main.tf` `local.app_buckets` |
| `stacks/basket/`: `module "app"` (tanstack_app, `signup_mode = "request"`), the bucket ExternalSecret, worker Deployment with the `fetch` sidecar container, worker metrics Service, `CLAUDE_AGENT_URL` | new stack, modelled on `stacks/real-estate-crawler/wrongmove-jobs.tf` |
| chrome-service NetworkPolicy admits namespace `basket` on 9222 | `stacks/chrome-service` |
| `basket_.+` allowlist and rule group `Basket` | `stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl` ([contracts/metrics-and-alerts.md](contracts/metrics-and-alerts.md)) |
| GitHub mirror and CI secrets | `scripts/offinfra-onboard` |
| Optional, later, needs Viktor's go: proxy on the London Flint 2 router over WireGuard, then `LONDON_PROXY_URL` | research R5 |

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Python sidecar (`fetcher/`) beside the Bun app | Bun's `fetch` cannot present Chrome's TLS and HTTP/2 fingerprint, which Akamai checks for Tesco, Sainsbury's and Waitrose; Lidl UK answered a plain request 401 and the curl_cffi one 200 (research R6); curl_cffi is the maintained library that does this, and it also reads leaflet PDFs | curl-impersonate as a subprocess or `bun:ffi` binding is custom glue for the same library; chrome-service for every chain would hold a shared browser for hours a day (research R3) |
