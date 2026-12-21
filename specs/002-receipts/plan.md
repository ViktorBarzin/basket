# Implementation Plan: Receipts and the Due list

**Branch**: `002-receipts` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-receipts/spec.md`

## Summary

A Shopper photographs a paper Receipt on their phone. The browser cuts a long photo into readable tiles and uploads them to the app's bucket. The worker asks Claude, through claude-agent-service, to read the Store, date, total and lines, then a second call matches each line to a Product of that Chain or to a Product type. The Shopper checks the lines, fixes what is wrong and confirms. A confirmed Receipt adds In-store prices for its matched Products and becomes the Shopper's Purchases. A Rhythm per Shopper, Product type and Country is computed from the gaps between Purchases, and the Due list shows what is due for the next Trip in one Country. Details: [research.md](research.md). The tables of 001 are reused as they are: [../001-prices/data-model.md](../001-prices/data-model.md).

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.4.3.

**Primary Dependencies**: As 001. No new library: tiling uses the browser's `createImageBitmap` and canvas; matching uses Postgres `pg_trgm`.

**Storage**: Postgres tables in [data-model.md](data-model.md); photo tiles in the `basket` bucket under `receipts/<sub>/`.

**Testing**: `bun test` (Rhythm and total check as pure functions, DB tests for ownership and duplicates, a fake claude-agent-service), Playwright for upload, review and the Due list. Test names start with requirement IDs.

**Target Platform**: As 001; the upload flow must work in iPhone Safari.

**Project Type**: Web application with the 001 worker.

**Performance Goals**: Shutter to Confirm under 1 minute for a 20-line Receipt (outcome.receipt-under-1min); a Due list in under 500 ms.

**Constraints**: Two Claude calls per Receipt, no new spend; photos never leave the app except to claude-agent-service; data per Shopper only.

**Scale/Scope**: A handful of invited Shoppers, a few Receipts a week each, 20 to 60 lines per Receipt.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
|---|---|---|
| One default stack | Pass | TypeScript only; Rhythm is a few medians, not numeric work |
| Server-only code in `*.server.ts` | Pass | `src/server/receipts/*.server.ts`, `src/server/due/*.server.ts`; `src/lib/rhythm.ts` is pure and has no server imports |
| Server functions for the UI, `/api` for everyone else | Pass, one note | Review and Due list use server functions. Tile upload and download are `/api` routes because they stream raw bodies, as the stack guide's `/api/files` example does; they are called only by the app's own pages |
| Additive changes | Pass | New tables; `shopper_settings` is new here and gains columns in 003 |
| Writes notify inside their transaction | Pass | Receipt and Due list writes publish to the owner's `sub`; receipt Prices publish `priceKeys` to `null` |
| One codebase for Cloud and the infra path | Pass | Tiles in the Bucket; no disk state |

Post-design re-check: passes.

## Project Structure

### Documentation (this feature)

```text
specs/002-receipts/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    ├── ui.md
    └── claude-calls.md
```

### Source Code (repository root)

```text
src/
├── lib/
│   ├── rhythm.ts                 # pure: rhythm(), isDue(), isAbandoned()
│   ├── receipt-total.ts          # pure: effective amounts, total difference
│   ├── tiles.ts                  # browser: cut a photo into JPEG tiles
│   └── i18n.ts                   # en and bg strings
├── server/
│   ├── receipts/
│   │   ├── api.server.ts         # zod schemas for the /api routes
│   │   ├── read.server.ts        # receipt.read job
│   │   ├── match.server.ts       # receipt.match job, candidates
│   │   ├── confirm.server.ts     # fingerprint, duplicates, receipt Prices
│   │   └── fixtures/
│   ├── due/list.server.ts        # Purchases, Trips, Due list
│   ├── receipts.functions.ts
│   └── due.functions.ts
└── routes/
    ├── receipts/index.tsx, receipts/new.tsx, receipts/$receiptId.tsx
    ├── due.tsx
    ├── settings.tsx
    └── api/receipts/…            # contracts/ui.md
```

**Structure Decision**: Same single project as 001; receipts and the Due list get their own server folders and reuse 001's Claude client, interval writer and Store table.

## Delivery order

1. Upload, tiles and the read job against the fake service; review page; total check.
2. Store picking and adding; confirm with duplicates; receipt Prices.
3. Matching job and line corrections.
4. Rhythm, Trips and the Due list; language setting.
5. Live test set of 30 Receipts; choose `sonnet` or `haiku` for reading by measurement (research R2).

## Infra changes

None beyond 001's: the same bucket, worker and claude-agent token.

## Complexity Tracking

No violations.
