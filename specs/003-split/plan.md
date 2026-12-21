# Implementation Plan: The Split

**Branch**: `003-split` | **Date**: 2026-12-21 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-split/spec.md`

## Summary

A Shopper picks My stores per Country, the Loyalty cards they hold, the most Stores a Split may use (N) and a Minimum saving. For the open Trip's Due list, Basket builds an offer per item and Store from fresh Prices valid on the Trip date, then searches every set of My stores up to N, adding a Store only when it saves at least the Minimum saving. The Split shows each Store's items and total, the cheapest single Store, the Saving, the Store the gate kept out and the items it could not price. It runs on request in the web pod as a pure TypeScript function. Details: [research.md](research.md). Prices come from [../001-prices/data-model.md](../001-prices/data-model.md); the Due list and Trips from [../002-receipts/data-model.md](../002-receipts/data-model.md).

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.4.3.

**Primary Dependencies**: As 001; no new library.

**Storage**: Postgres tables in [data-model.md](data-model.md); the last Split per Trip as JSON.

**Testing**: Table tests of `split()` and `offers()` over 20 hand-worked lists, a DB test for `getSplit` timing, Playwright for `/stores` and `/split`. Test names start with requirement IDs.

**Target Platform**: As 001, phone first.

**Project Type**: Web application; no worker job in this area.

**Performance Goals**: A 40-item Split in under 2 s (outcome.split-instant).

**Constraints**: At most 20 of My stores per Country and N at most 5, so the search stays exhaustive.

**Scale/Scope**: A handful of Shoppers, 2 to 20 Stores each per Country, Due lists of 10 to 40 items.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
|---|---|---|
| One default stack | Pass | `split()` is a small exhaustive search in TypeScript, not numeric work for Python |
| Server-only code in `*.server.ts` | Pass | The offer query is in `src/server/split/offers.server.ts`; `src/lib/split.ts` is pure |
| Server functions for the UI | Pass | All calls are server functions; no outside caller |
| Additive changes | Pass | New tables and one new column with a default |
| Writes notify inside their transaction | Pass | Settings, stores, cards and pins publish to the owner's `sub` |
| One codebase for Cloud and the infra path | Pass | No new env or state outside Postgres |

Post-design re-check: passes.

## Project Structure

### Documentation (this feature)

```text
specs/003-split/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── ui.md
```

### Source Code (repository root)

```text
src/
├── lib/
│   ├── split.ts                # pure: split(), cheapest single Store, Saving
│   ├── split.test.ts
│   └── split-cases/            # 20 hand-worked lists
├── server/
│   ├── split/offers.server.ts  # current_price for the Trip, offers() per item and Store
│   ├── split.functions.ts
│   └── stores.functions.ts
└── routes/
    ├── stores.tsx
    └── split.tsx
```

**Structure Decision**: Same single project. The algorithm is pure and separate from the query, so the hand-worked lists test it without a database.

## Delivery order

1. `split()` with the 20 hand-worked lists, test first.
2. `offers()` and `getSplit` against seeded Prices; timing test.
3. `/stores` (My stores, add a UK Store, cards, settings), then `/split`, then the pin toggle on `/due`.

## Infra changes

None.

## Complexity Tracking

No violations.
