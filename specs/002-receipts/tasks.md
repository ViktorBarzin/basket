---
description: "Task list for Receipts and the Due list"
---

# Tasks: Receipts and the Due list

**Input**: Design documents from `specs/002-receipts/`: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/ui.md](contracts/ui.md), [contracts/claude-calls.md](contracts/claude-calls.md), [quickstart.md](quickstart.md). Shared tables come from [../001-prices/data-model.md](../001-prices/data-model.md).

**Tests**: Required. AGENTS.md and the plan ask for test-first work. Every acceptance scenario has a test whose name starts with its requirement ID, for example `test("receipt.total-check: lines that miss the total by 0.40 show 0.40", ...)`. Write each test first and see it fail before the implementation task that follows it.

**Organization**: Phases follow the plan's delivery order (plan.md, "Delivery order"). Delivery steps 1 to 3 build User Story 1. Step 4 builds User Stories 2, 3 and 4 and the language setting. Step 5 is the live test set.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel with other [P] tasks of the same phase (different files, no open dependency).
- **[Story]**: the user story from spec.md (US1 to US4). Setup, Foundational, cross-cutting and Polish tasks have no story label.
- **SHARED** at the end of a task names a file that other areas (001, 003, 004) also edit: `src/server/db/schema.server.ts`, `src/server/env.server.ts`, `src/start.ts`, `src/lib/query-keys.ts`, `drizzle/`, `package.json`, `.github/`, `.woodpecker/`, and in this area also `src/entrypoints/worker.ts`, `e2e/stack.ts` and `src/routes/__root.tsx`. A SHARED task is never [P]. Pull the latest branch state before it, keep the edit small, and run `bun run db:generate` only after the other areas' schema edits are in.

## Path conventions

Single project at the repo root (plan.md, "Project Structure"). Unit and DB tests sit beside their module as `*.test.ts` and run with `bun run test`. Browser tests are `e2e/*.spec.ts` and run with `bun run test:e2e`. DB and HTTP tests need `TEST_DATABASE_URL` and a fresh `bun run build`.

---

## Phase 1: Setup

**Purpose**: confirm what 001 provides and prepare fixtures. No production code.

- [ ] T001 Check that 001's prerequisites exist and stop this area until they do: the `country`, `chain`, `store` (with `added_by_sub`), `source` (rows `receipts-gb` and `receipts-bg`), `product`, `product_type` (`name_en`, `name_bg`) and `price` (with `receipt_line_id`) tables in `src/server/db/schema.server.ts`; the Claude client in `src/server/claude/client.server.ts`; the interval writer in `src/server/collect/intervals.server.ts`; the current-price query in `src/server/prices/query.server.ts`; the pg-boss worker in `src/entrypoints/worker.ts`
- [ ] T002 Load the TanStack skills before any Start code (`bun run intent load @tanstack/start-client-core#start-core`, `#start-core/server-routes`, `#start-core/server-functions`, `@tanstack/router-core#router-core`) and read "Files on Cloud" in `/home/wizard/code/app-kit/docs/stack.md` for the streaming upload and download routes that `src/routes/api/receipts/` will copy
- [x] T003 [P] Make two synthetic Receipt photos with no personal details, a short one and one taller than 1.5 times its width, with a throwaway script under `/dev/shm` that is not committed; save them as `e2e/fixtures/tesco-receipt.jpg` and `e2e/fixtures/long-receipt.jpg`
- [ ] T004 [P] Write the fake claude-agent-service answers in the shapes of `contracts/claude-calls.md`: `read-tesco.json` (lines add up), `read-total-off.json` (lines miss the total by 0.40), `read-unreadable.json` (one `unreadable` part), `read-adjustments.json` (a "CLUBCARD PRICE SAVING" discount, a bottle deposit, a loose item in kg), `read-kaufland-bg.json` (Bulgarian wording, EUR), `match-tesco.json` (one Product match, one direct type, one `new_type`) in `src/server/receipts/fixtures/`

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: tables, keys, strings and test doubles that every story needs.

**No user story work starts until this phase is done.**

- [x] T005 Add the 002 tables and enums to `src/server/db/schema.server.ts`: `shopper_settings` (data-model.md `shopper_settings.language`), `receipt` (data-model.md `receipt.status`, `receipt.store_id`, `receipt.purchased_at`, `receipt.country_code`, `receipt.fingerprint`, `receipt.duplicate_of`, `receipt.unreadable`, `receipt.read_raw`), the partial unique index on `(owner_sub, fingerprint) where status = 'confirmed'`, `receipt_tile` (data-model.md `receipt_tile.object_key`, `receipt_tile.bytes`, PK `(receipt_id, position)`), `receipt_line` (data-model.md `receipt_line.quantity`, `receipt_line.quantity_unit`, `receipt_line.amount_minor`, `receipt_line.kind`, `receipt_line.adjusts_line_id`, `receipt_line.product_id`, `receipt_line.product_type_id`, `receipt_line.match_source`, `receipt_line.price_id`, `receipt_line.edited`) with a check constraint `quantity > 0`, `trip` (data-model.md `trip.status`, with a partial unique index on `(owner_sub, country_code) where status = 'open'`) and `due_edit` (data-model.md `due_edit.action`, `due_edit.quantity`, PK `(trip_id, product_type_id)`). SHARED
- [x] T006 Run `bun run db:generate` for the T005 tables, and add a custom migration that runs `create extension if not exists pg_trgm` (research R3) unless 001 already created it; commit both under `drizzle/`. SHARED
- [x] T007 Add `receiptKeys`, `dueKeys` and `settingsKeys` to `src/lib/query-keys.ts` (contracts/ui.md). SHARED
- [x] T008 [P] Write `src/lib/i18n.test.ts`: every dictionary key has a non-empty `en` and `bg` string, and `t("bg", key)` returns the Bulgarian string (the type in T009 makes a missing language a compile error, which `bun run typecheck` checks)
- [x] T009 [P] Extend 001's `src/lib/i18n.tsx`: one typed dictionary with `en` and `bg` both required per key, `t(language, key)`, and the `Language` type `en | bg` (research R10). Each later UI task adds its own keys here
- [x] T010 [P] Write `src/server/settings.server.test.ts` (built there, since `src/server/agent/shopper.server.ts` already resolves who a caller is): `shopper.language: a first visit with Accept-Language bg stores bg`, `shopper.language: a first visit with no Accept-Language stores en`, and a second visit keeps the stored value (data-model.md `shopper_settings.language`)
- [x] T011 Create `src/server/settings.server.ts` with `shopperSettings(db, sub, acceptLanguage)`, which reads the row or inserts it with the language from `Accept-Language` (research R10)
- [x] T012 [P] Create the fake claude-agent-service in `src/test/fake-claude.server.ts`, or extend 001's if it exists: a `Bun.serve` stand-in for `POST /v1/chat/completions` that answers from a named fixture in `src/server/receipts/fixtures/`, records each request (model, number of image parts), and can answer 503 to test the failure path
- [x] T013 [P] Create an in-memory S3 stand-in in `src/test/fake-s3.server.ts`, or reuse 001's if it exists: path-style `PutObject` and `GetObject` enough for `putStream` and `getStream` in `src/server/bucket.server.ts`, with a way for tests to list stored keys
- [x] T014 Extend `e2e/stack.ts` (through `e2e/receipts-control.ts`) to start the fake claude-agent-service and the S3 stand-in, pass `CLAUDE_AGENT_URL`, `CLAUDE_AGENT_TOKEN` and the `S3_*` variables to the server, run the Receipt jobs on pg-boss in the stack process as the worker does, and add a control endpoint that sets the fixture name for the next `receipt.read` and `receipt.match` call. SHARED
- [x] T015 Add the Receipts, Due list and Settings links to the page header in `src/routes/__root.tsx`, with labels from `src/lib/i18n.ts` in the Shopper's language. SHARED

**Checkpoint**: migrations apply on the test database, `bun run check && bun run build && bun run typecheck` pass, and the e2e stack starts with both fakes.

---

## Phase 3: User Story 1, part A: upload, read and review (Priority: P1), delivery step 1

**Goal**: a Shopper photographs a Receipt, Basket reads it through the fake service, and the review page shows the Store, date, total and every line, with the total check and unreadable parts.

**Independent test**: as `DEV_USER=a`, upload `e2e/fixtures/tesco-receipt.jpg`; tiles land under `receipts/a/`, and the review page shows every line of `read-tesco.json`. With `read-total-off.json` it shows `total-difference` 0.40. With `read-unreadable.json` it names the part and asks for a new photo.

### Tests for part A (write first, see them fail)

- [x] T016 [P] [US1] Write `src/lib/receipt-total.test.ts`: `receipt.total-check: lines that miss the total by 0.40 give a difference of 40`, `receipt.total-check: a zero difference clears the flag`, `receipt.discount-lines: a discount lowers the effective amount of the item it adjusts`, and a deposit with no item still counts toward the total (research R5, R6)
- [x] T017 [P] [US1] Write `src/lib/tiles.test.ts` for the pure `tilePlan(width, height)`: `receipt.photo-upload: a photo taller than 1.5 times its width is cut into tiles with 10% overlap`, a short photo is one tile, and no tile's long edge passes 1568 px (research R1)
- [x] T018 [P] [US1] Write `src/lib/receipt-status.test.ts` for the transitions in data-model.md `receipt.status`: each allowed move passes, and each other move (for example `confirmed` to `reading`) is refused
- [x] T019 [P] [US1] Write `src/server/receipts/api.server.test.ts` against the built server, modelled on `src/server/http.server.test.ts`: `POST /api/receipts` answers 201 with status `uploading`; a tile answers 201 `{position, sha256}` and is stored at data-model.md `receipt_tile.object_key`; `receipt.keeps-photo: GET of a tile streams the stored JPEG`; a tile over data-model.md `receipt_tile.bytes` answers 413; a body that is not `image/jpeg` answers 415; a tile for a Receipt not `uploading` or `unreadable` answers 409; submit answers 202 and queues `receipt.read`; `receipt.no-duplicates: a submit whose tile hashes equal an earlier Receipt's answers 409 same_photo with that receiptId`; `shopper.own-data: Shopper b gets 404 for Shopper a's Receipt and tile`; a call without the CSRF header answers 403
- [x] T020 [P] [US1] Write `src/server/receipts/read.server.test.ts` with the fake service and the test database: `receipt.reads-lines: the Tesco answer saves Store name, date, total and every line in minor units`; `receipt.unreadable-said: an answer with an unreadable part sets status unreadable, stores the part, and adds no line the answer did not give`; `receipt.discount-lines: a discount line is stored with kind discount and adjusts_line_id of its item`; a loose item is stored with `quantity_unit = kg` and its weight as quantity; a null field in the answer stays null; an answer that fails zod sets `read_error`; a second 503 sets status `failed`; the job makes exactly one call with one image part per tile; it publishes `receiptKeys` to the owner's `sub`
- [x] T021 [P] [US1] Write `src/server/receipts/lines.server.test.ts`: `receipt.shopper-confirms: an edited line is saved with edited true and read back after reload`; adding and deleting a line work before and after confirm; a quantity of 0 is refused (data-model.md `receipt_line.quantity`); `adjusts_line_id` on an `item` line is refused (data-model.md `receipt_line.adjusts_line_id`); `shopper.own-data: Shopper b cannot edit Shopper a's line`
- [x] T022 [US1] Write `e2e/receipts.spec.ts` part A: `receipt.photo-upload: a Shopper uploads a photo and sees tiles upload`; `receipt.reads-lines: the review page shows Store, date, total and every line` (test id `receipt-line` inside `receipt-lines`); `receipt.shopper-confirms: an edited line keeps its edit after reload`; `receipt.total-check: total-difference shows 0.40`; `receipt.unreadable-said: unreadable-part names the part and asks for a new photo`; the long photo uploads as more than one tile

### Implementation for part A

- [x] T023 [P] [US1] Implement `src/lib/receipt-total.ts`: effective amount per item line (data-model.md "Effective amount") and the total difference of research R6
- [x] T024 [P] [US1] Implement `src/lib/tiles.ts`: the pure `tilePlan`, and `cutPhoto(file)` that decodes with `createImageBitmap`, draws each tile on a canvas and encodes JPEG at quality 0.85 (research R1)
- [x] T025 [P] [US1] Implement `src/lib/receipt-status.ts`: the status type and a `nextStatus(from, event)` function for data-model.md `receipt.status`
- [x] T026 [P] [US1] Write the zod schemas for the four `/api/receipts` routes, including the `x-tile-position` header and the 5 MiB limit, in `src/server/receipts/api.server.ts`
- [x] T027 [US1] Implement `src/server/receipts/tiles.server.ts`: create a Receipt, stream one tile into the bucket while hashing SHA-256 and counting bytes, refuse past 5 MiB, insert `receipt_tile`, find an earlier Receipt of the same Shopper with equal tile hashes, and stream a tile back only when its key starts with `receipts/<sub>/` (research R1, R4, R11)
- [x] T028 [US1] Add the server routes with `appAuth.handleApi`: `src/routes/api/receipts/index.ts`, `src/routes/api/receipts/$receiptId/tiles/index.ts`, `src/routes/api/receipts/$receiptId/tiles/$position.ts`, `src/routes/api/receipts/$receiptId/submit.ts` (contracts/ui.md "/api routes")
- [x] T029 [US1] List the four `/api/receipts` routes in `known` in `src/start.ts`. SHARED
- [x] T030 [US1] Implement the `receipt.read` job in `src/server/receipts/read.server.ts`: load tiles, call model `sonnet` through `src/server/claude/client.server.ts` with the system message of research R2, validate the answer with zod, convert amounts to minor units, write lines with `kind` and `adjusts_line_id` resolved from `adjusts`, store `read_raw` and `unreadable`, move the status, and publish `receiptKeys` to the owner's `sub` in the same transaction
- [x] T031 [US1] Register the `receipt.read` job in `src/entrypoints/worker.ts` within 001's concurrency limit (at most 2 Claude jobs at once). SHARED
- [x] T032 [US1] Implement `src/server/receipts/lines.server.ts` (update, add, delete; set `edited`; validate against data-model.md `receipt_line.quantity`, `receipt_line.kind`, `receipt_line.adjusts_line_id`) and the server functions `listReceipts`, `getReceipt`, `updateLine`, `addLine`, `deleteLine` in `src/server/receipts.functions.ts`, each with `requireMember(getRequest())` and a filter on the caller's `sub`
- [x] T033 [US1] Build `src/routes/receipts/new.tsx`: `<input type="file" accept="image/*" capture="environment" multiple>`, tiles cut with `cutPhoto`, uploaded in order with progress, then "Read" calls submit; on 409 `same_photo` it links to the earlier Receipt
- [x] T034 [US1] Build `src/routes/receipts/$receiptId.tsx`: stacked tiles beside the lines, each line's name, quantity, unit, amount and kind, edit, add and delete, the `unreadable-part` list with a "Take a new photo" action, `total-difference`, and live updates through `useRealtimeInvalidation`; strings in `src/lib/i18n.ts`
- [x] T035 [US1] Build `src/routes/receipts/index.tsx`: the Shopper's Receipts with date, Store, total, status and the "check total" flag

**Checkpoint**: T016 to T022 pass. Part A works alone with the fake service.

---

## Phase 4: User Story 1, part B: Store, confirm, duplicates and receipt Prices (Priority: P1), delivery step 2

**Goal**: the Shopper picks or adds the Store, gives each item line a Product type, and confirms. A second photo of the same paper ends `duplicate`. Confirmed lines become Purchases, and matched lines add In-store prices.

**Independent test**: confirm the Tesco Receipt, then upload and confirm a second photo of it. The second ends `duplicate`, and the Purchase count is unchanged.

### Tests for part B (write first, see them fail)

- [x] T036 [P] [US1] Write `src/server/receipts/store.server.test.ts`: the Chain is found by name within the Country the currency gives; a Store with `pg_trgm` similarity above 0.6 on name and address is preselected; below that, no Store is set and candidates are listed; `setReceiptStore` with `newStore` inserts a Store with `added_by_sub` set to the Shopper (research R3)
- [x] T037 [P] [US1] Write `src/server/receipts/confirm.server.test.ts`: confirm is refused without data-model.md `receipt.store_id` or `receipt.purchased_at`, and when an item line has no Product and no Product type (data-model.md `receipt_line.product_type_id`, match.line-to-type); confirm sets data-model.md `receipt.country_code` from the Store and `receipt.fingerprint` from research R4; `receipt.no-duplicates: a second Receipt with the same fingerprint ends duplicate with duplicate_of set, and the Purchase count does not change`; `match.receipt-price: a matched line opens an In-store price in source receipts-gb at that Store on that date, sets price.receipt_line_id and the line's price_id`; a "Clubcard Price" discount makes the matched Price a Card price at the effective amount and the printed amount a Shelf price (research R5); a line with no Product writes no Price; an `unreadable` Receipt can be confirmed with the lines that were read; `receipt.shopper-confirms: editing a confirmed line keeps the Receipt confirmed and updates its receipt Price`; receipt Prices publish `priceKeys` to `null`, and the Receipt publishes `receiptKeys` to the owner's `sub`
- [x] T038 [P] [US1] Write `src/server/due/purchases.server.test.ts` for the `purchase` view (data-model.md "purchase (view)"): `receipt.discount-lines: discount and deposit lines are not Purchases`; `receipt.no-duplicates: lines of a duplicate Receipt never appear`; `product_type_id` is the Product's type, else the line's; `size_in_type_unit` is the Product's size times quantity, or the weight for kg lines; `purchased_on` is the date in the Country's time zone
- [x] T039 [US1] Extend `e2e/receipts.spec.ts` with part B: the Shopper picks a Store and a Product type per line and sees "Confirmed" after `confirm-receipt`; an unknown Store must be picked or added before confirm; `receipt.no-duplicates: a second photo of the same Receipt ends duplicate and links to the first`

### Implementation for part B

- [x] T040 [US1] Add the `purchase` view to `src/server/db/schema.server.ts` (Drizzle `pgView`, data-model.md "purchase (view)"), then run `bun run db:generate` and commit the migration under `drizzle/`. SHARED
- [x] T041 [US1] Implement Store matching in `src/server/receipts/store.server.ts` and call it at the end of the read job in `src/server/receipts/read.server.ts`; add `setReceiptStore` to `src/server/receipts.functions.ts`
- [x] T042 [US1] Implement `src/server/receipts/confirm.server.ts`: the checks, the fingerprint, the duplicate rule (catch the partial unique index as the final guard), the Country, and receipt Prices through 001's interval writer in source `receipts-<country>`, with Card and Shelf kinds per research R5, all in one transaction with both realtime publishes; re-write a line's receipt Price when a confirmed line is edited in `src/server/receipts/lines.server.ts`
- [x] T043 [US1] Add `confirmReceipt` to `src/server/receipts.functions.ts` (contracts/ui.md)
- [x] T044 [US1] Add to `src/routes/receipts/$receiptId.tsx`: the Store picker with candidates and "add Store" (Chain, name, address), a Product type select per item line (the Country's types in the Shopper's language), the `confirm-receipt` button, and the duplicate notice with a link

**Checkpoint**: User Story 1 acceptance scenarios 1 to 4 pass with Product types picked by hand.

---

## Phase 5: User Story 1, part C: matching and line corrections (Priority: P1), delivery step 3

**Goal**: after the read, one `haiku` call matches each line to a Product of the Chain or to a Product type, and the Shopper can change either.

**Independent test**: read the Tesco fixture; the matched line shows its Product, the unmatched line shows its type, and changing a type persists with `match_source = shopper`.

### Tests for part C (write first, see them fail)

- [x] T045 [P] [US1] Write `src/server/receipts/match.server.test.ts`: candidates are at most 8 Products of the Receipt's Chain, first those with a Price at that Store or chain-wide within 7 days whose amount equals the line's unit amount, then the closest names by `pg_trgm` (research R7); `match.line-to-product: a candidate the answer picks sets product_id, and the line's type is the Product's`; `match.line-to-type: a line with no Product gets the answer's type_id, or a new Product type with name_en and name_bg from new_type`; an unknown candidate or type id fails the answer; the job makes exactly one `haiku` call per Receipt; a line with `match_source = shopper` is not overwritten by a late match job; it publishes `receiptKeys` to the owner and `typeKeys` to `null` when it adds a type
- [x] T046 [P] [US1] Extend `src/server/receipts/lines.server.test.ts`: `match.shopper-corrects: changing a line's Product or Product type sets match_source shopper` (data-model.md `receipt_line.match_source`), and choosing a Product clears the direct `product_type_id`
- [x] T047 [US1] Extend `e2e/receipts.spec.ts`: `match.shopper-corrects: the Shopper changes a line's Product type and the change stays after reload`; two Claude calls in total for one Receipt, counted by the fake service

### Implementation for part C

- [x] T048 [US1] Implement the `receipt.match` job and candidate query in `src/server/receipts/match.server.ts` (contracts/claude-calls.md "receipt.match"); queue it from the end of the read job in `src/server/receipts/read.server.ts`
- [x] T049 [US1] Register `receipt.match` in `src/entrypoints/worker.ts`. SHARED
- [x] T050 [US1] Let `updateLine` take `productId` or `productTypeId` and set `match_source = 'shopper'` in `src/server/receipts/lines.server.ts`; return each line's candidates from `getReceipt` in `src/server/receipts.functions.ts`
- [x] T051 [US1] Replace the type select in `src/routes/receipts/$receiptId.tsx` with a Product and type picker: the line's candidates first, then any type of the Country, with a "matched by Claude" or "changed by you" note

**Checkpoint**: User Story 1 is complete. The Shopper's work per Receipt is to check and confirm.

---

## Phase 6: User Story 2: see what is due (Priority: P1), delivery step 4

**Goal**: the Due list for one Country shows the Product types whose Rhythm makes them due by the Trip date, in the usual size, with manual edits kept for the Trip.

**Independent test**: seed 4 weeks of confirmed Receipts; milk bought every 6 to 8 days, last 7 days ago, is on the list; a type bought once is not.

### Tests for User Story 2 (write first, see them fail)

- [x] T052 [P] [US2] Write `src/lib/rhythm.test.ts`, one test per rule of research R8: `rhythm.needs-two-purchases: one purchase day gives no Rhythm`; Purchases on the same day merge; the usual size is the median pack size; `usual_gap` is the median gap and one long gap does not move it; `rhythm.quantity-aware: buying 2 packs pushes the next due date out twice as far`; `due.lists-due-types: milk bought every 6 to 8 days and last bought 7 days ago is due today`; `due.drops-abandoned: a type overdue by more than twice its usual gap is not due`, and it is due again after a new Purchase
- [x] T053 [P] [US2] Write `src/server/due/list.server.test.ts` on the test database: `due.lists-due-types: milk is on the London Due list, in the usual size`; `rhythm.needs-two-purchases: a type bought once is not on the Due list`; opening the Due list for a Country with no open Trip creates one dated today (data-model.md `trip.status`, one `open` per Shopper and Country); `setTripDate` moves the date and the list follows; `due.manual-edits-kept: an added and a removed type stay so for the Trip, and a later edit of the same type replaces the earlier one` (data-model.md `due_edit.action`, `due_edit.quantity`); a confirmed Receipt in the Trip's Country dated on or after the Trip date closes the Trip; `shopper.own-data: Shopper b's Due list never uses Shopper a's Purchases`; a Due list for 50 types answers in under 500 ms
- [x] T054 [US2] Write `e2e/due.spec.ts`: `due.lists-due-types: due-items lists a seeded due type`; `due.manual-edits-kept: an added and a removed item stay so after reload`; seed Purchases through a control endpoint in `e2e/stack.ts`. SHARED

### Implementation for User Story 2

- [x] T055 [P] [US2] Implement `src/lib/rhythm.ts`: `rhythm(purchases)`, `isDue(rhythm, tripDate)`, `isAbandoned(rhythm, tripDate)` per research R8, with no server imports
- [x] T056 [US2] Implement `src/server/due/list.server.ts`: read the Shopper's `purchase` rows for one Country, group by Product type, compute Rhythms, find or create the open Trip, apply `due_edit` rows, and return `{trip, country, items}` in the shape of contracts/ui.md `getDueList`, so 004's `/api/v1/due` can call the same function
- [x] T057 [US2] Close the open Trip of the Receipt's Country inside the confirm transaction in `src/server/receipts/confirm.server.ts` when `purchased_at` is on or after `trip_date`, and publish `dueKeys` to the owner's `sub`
- [x] T058 [US2] Add `getDueList`, `setTripDate` and `editDue` to `src/server/due.functions.ts`, each publishing `dueKeys` to the owner's `sub` on writes
- [x] T059 [US2] Build `src/routes/due.tsx`: the Trip date, `due-items` with one `due-item` per type showing its name in the Shopper's language and usual size, add a type by hand with a quantity, remove a type, and live updates; strings in `src/lib/i18n.ts`

**Checkpoint**: User Stories 1 and 2 work. The Due list for the default Country is usable.

---

## Phase 7: User Story 3: keep each Country apart (Priority: P2), delivery step 4

**Goal**: Rhythms never mix Countries, and the Due list opens on the Country of the latest Receipt with a switch.

**Independent test**: seed 3 weeks of London Purchases and older Sofia Purchases for one Shopper; the Sofia Due list ignores the London ones.

### Tests for User Story 3 (write first, see them fail)

- [x] T060 [P] [US3] Extend `src/server/due/list.server.test.ts`: `rhythm.per-shopper-per-country: 3 weeks of London Purchases do not change the Sofia Due list`; `due.country-of-trip: with the latest Receipt from a Sofia Store, the Due list opens on BG`; `due.country-of-trip: asking for GB returns the London list and its own Trip`
- [x] T061 [US3] Extend `e2e/due.spec.ts`: `due.country-of-trip: /due opens on Sofia and country-switch moves it to London`

### Implementation for User Story 3

- [x] T062 [US3] Default the Country to the Country of the Shopper's latest confirmed Receipt, and keep every Rhythm query filtered on one Country, in `src/server/due/list.server.ts`
- [x] T063 [US3] Add the `country-switch` control to `src/routes/due.tsx`, with the Country in the URL search params so a reload keeps it

**Checkpoint**: User Stories 1 to 3 work.

---

## Phase 8: User Story 4: track items no one else prices (Priority: P3), delivery step 4

**Goal**: lines with no Product still become Purchases of a Product type, and due items with no current Price show the last price paid and its Store, marked as not compared.

**Independent test**: confirm Receipts with "bakery bread" that matches no Product; when due, it shows the last paid price and Store with `not-compared`.

### Tests for User Story 4 (write first, see them fail)

- [x] T064 [P] [US4] Extend `src/server/receipts/confirm.server.test.ts`: `match.line-to-type: a confirmed line with no Product becomes a Purchase of its Product type and writes no Price`
- [x] T065 [P] [US4] Extend `src/server/due/list.server.test.ts`: `due.uncompared-items: a due type with no current Price at any Store in the Country shows the last price paid and its Store, with compared false`; a due type with a current Price has compared true and no `lastPaid`
- [x] T066 [US4] Extend `e2e/due.spec.ts`: `due.uncompared-items: the bakery bread item shows not-compared with its last price and Store`

### Implementation for User Story 4

- [x] T067 [US4] Add `lastPaid` (effective amount per unit and Store of the latest Purchase) and `compared` to each item in `src/server/due/list.server.ts`, using 001's current-price query in `src/server/prices/query.server.ts` to decide `compared`
- [x] T068 [US4] Show the last price, the Store and a `not-compared` label for such items in `src/routes/due.tsx`; strings in `src/lib/i18n.ts`

**Checkpoint**: all four user stories work with the fakes.

---

## Phase 9: Shopper settings and ownership (cross-cutting), delivery step 4

**Purpose**: the language setting and the Shopper rules that cover every page.

- [x] T069 [P] Write `e2e/settings.spec.ts`: `shopper.language: switching to bg shows the pages in Bulgarian and Product types by name_bg, while Receipt lines keep the shop's wording`
- [x] T070 [P] Write `e2e/ownership.spec.ts`: `shopper.own-data: Shopper b gets 404 for Shopper a's Receipt page, tiles and Due list, and sees none of a's Receipts in the list`
- [x] T071 [P] Write `src/server/receipts/no-notifications.server.test.ts`: `shopper.no-notifications: reading, confirming a Receipt and opening the Due list send no request to any host but the fake claude-agent-service and the S3 stand-in`, by recording every outgoing `fetch`
- [x] T072 [P] Extend `e2e/auth.spec.ts`: `shopper.invite-only: a person not approved lands on the access request page and cannot open /receipts`
- [x] T073 Add `setLanguage` to `src/server/settings.functions.ts`, publishing `settingsKeys` to the owner's `sub`, and build `src/routes/settings.tsx` with the language choice
- [x] T074 Use the Shopper's language for every string and Product type name across `src/routes/receipts/`, `src/routes/due.tsx` and `src/routes/__root.tsx`. SHARED (`__root.tsx`)

**Checkpoint**: every functional requirement in spec.md has a passing test that names its ID.

---

## Phase 10: Live test set and model choice, delivery step 5

**Purpose**: measure reading on real Receipts and choose `sonnet` or `haiku` (research R2). This uses Viktor's claude-agent-service only, never a grocery Chain. Receipt photos stay private: they are not committed, and saved answers are scrubbed of loyalty card numbers and names first.

- [ ] T075 Write `src/entrypoints/receipt-eval.ts`, a reusable measuring tool, not a one-off: for a private folder of Receipt photos and hand-checked expected lines (kept out of the repo), it runs the read through the real client for a given model and prints, per Chain and overall, the share of lines with the right amount, the share needing no edit, and the median read time; add it to `build:entrypoints` in `package.json`. SHARED
- [ ] T076 Collect 30 real Receipts from at least 4 Chains with Viktor, run `src/entrypoints/receipt-eval.ts` with `sonnet`, and, if the median read takes over 30 s, with `haiku`; record the numbers and the chosen model in `specs/002-receipts/research.md` R2 and set the model in `src/server/receipts/read.server.ts` (outcome.lines-read-right)
- [ ] T077 Save 3 scrubbed real answers (one GB Chain, one BG Chain, one with an unreadable part) as extra fixtures in `src/server/receipts/fixtures/` and add a `receipt.reads-lines` case for each to `src/server/receipts/read.server.test.ts`
- [ ] T078 Measure outcome.lines-matched on the same 30 Receipts: count lines whose Product type the Shopper did not change, and record it in `specs/002-receipts/research.md` R7

---

## Phase 11: Polish and cross-cutting concerns

- [x] T079 Run the full local line from AGENTS.md "Test locally first" against `TEST_DATABASE_URL=postgresql://postgres:dev@127.0.0.1:39080/postgres` and fix every failure; a run with skipped tests is not done
- [ ] T080 [P] Check every test name in `src/**/*.test.ts` and `e2e/*.spec.ts` against spec.md: each requirement and each acceptance scenario has at least one test that starts with its ID; list any gap and close it
- [x] T081 [P] Check that no `*.server.ts` module is imported by a component or by `src/lib/*`: open `/receipts/new`, `/receipts/$receiptId` and `/due` in the e2e Chromium and see no hydration error
- [ ] T082 After deploy, run the live checks in `specs/002-receipts/quickstart.md`: time shutter to Confirm on the iPhone for a 20-line Receipt and capture it with `homelab ios shot` (outcome.receipt-under-1min), and confirm the `receipt` table has no `failed` rows
- [ ] T083 [P] Write what the build taught back into `specs/002-receipts/spec.md` (behaviour) and `specs/002-receipts/research.md` (reasons), and use only `GLOSSARY.md` words in UI strings in `src/lib/i18n.ts`
- [ ] T084 [P] Add the SQL that measures outcome.due-list-useful and outcome.no-false-due (share of a Trip's Purchases that were on its Due list; share of Due list items removed by hand) to the "Live checks" in `specs/002-receipts/quickstart.md`, to run after 6 weeks of Receipts

---

## Dependencies and execution order

### Phase dependencies

| Phase | Needs | Blocks |
|---|---|---|
| 1 Setup | 001's schema, Claude client, interval writer, price query and worker (T001) | 2 |
| 2 Foundational | 1 | all stories |
| 3 US1 part A | 2 | 4 |
| 4 US1 part B | 3 | 5, 6 |
| 5 US1 part C | 4 | 10 (T078) |
| 6 US2 | 4 (Purchases come from confirmed Receipts) | 7, 8 |
| 7 US3 | 6 | none |
| 8 US4 | 6, and 4 for T064 | none |
| 9 Cross-cutting | 3 to 8 for full coverage; T073 can start after 2 | 11 |
| 10 Live test set | 5 and a deploy | 11 (T083) |
| 11 Polish | all above | none |

### Story dependencies

- **US1** (P1) is the base: every Purchase comes from a confirmed Receipt.
- **US2** (P1) needs the `purchase` view from Phase 4, not the matching job: Product types picked by hand are enough. Phases 5 and 6 can run side by side after Phase 4.
- **US3** (P2) and **US4** (P3) extend the Due list of US2 and are independent of each other.

### Within each phase

- Tests first, and they fail before the implementation.
- Pure `src/lib/*` functions before server modules, server modules before server functions and routes, routes before pages.
- SHARED tasks run one at a time. Schema edits (T005, T040) come before their `bun run db:generate` and before any test that needs the tables.

### Parallel opportunities

- Phase 1: T003 and T004.
- Phase 2: T008 to T013 after T005 to T007.
- Phase 3: tests T016 to T021 together; then T023 to T026 together.
- Phase 4: tests T036 to T038 together.
- Phase 5 runs beside Phase 6 once Phase 4 is done (different files except `src/routes/receipts/$receiptId.tsx`, which only Phase 5 edits).
- Phases 7 and 8 together after Phase 6 (both edit `src/server/due/list.server.ts` and `src/routes/due.tsx`, so merge carefully or run them one after the other).
- Phase 9: T069 to T072 together.

---

## Parallel example: User Story 1, part A

```text
Task: "Write src/lib/receipt-total.test.ts (receipt.total-check, receipt.discount-lines)"
Task: "Write src/lib/tiles.test.ts (receipt.photo-upload)"
Task: "Write src/lib/receipt-status.test.ts"
Task: "Write src/server/receipts/api.server.test.ts (receipt.keeps-photo, receipt.no-duplicates, shopper.own-data)"
Task: "Write src/server/receipts/read.server.test.ts (receipt.reads-lines, receipt.unreadable-said)"
Task: "Write src/server/receipts/lines.server.test.ts (receipt.shopper-confirms)"
```

## Parallel example: User Story 2

```text
Task: "Write src/lib/rhythm.test.ts (rhythm.*, due.drops-abandoned)"
Task: "Write src/server/due/list.server.test.ts (due.lists-due-types, due.manual-edits-kept)"
Then:
Task: "Implement src/lib/rhythm.ts"
```

---

## Implementation strategy

### MVP first

1. Phases 1 and 2.
2. Phases 3 and 4: a Shopper can photograph, check and confirm a Receipt, with no duplicates and receipt Prices. Stop and check User Story 1 with the fakes.
3. Phase 6: the Due list for one Country. This is the first version worth putting in front of Viktor.

### Incremental delivery

1. Phase 5 (matching) removes most hand work per Receipt.
2. Phase 7 (Countries apart) before Viktor's next Sofia trip.
3. Phase 8 (unpriced items), then Phase 9 (language).
4. Phase 10 after the first deploy, on real Receipts.

### Working beside 001, 003 and 004

- 001 owns the tables this area references; 003 adds a column to `shopper_settings`; 004 calls `src/server/due/list.server.ts` from `/api/v1/due`. Keep the `getDueList` return shape stable once Phase 6 lands.
- Every SHARED task names its file. Do them in task order, rebase before each, and regenerate migrations instead of hand-editing them.

## Notes

- [P] tasks touch different files and depend on no open task.
- Each phase ends at a checkpoint that can be tested alone.
- No untyped `any`, no lint or type suppressions, no committed one-off scripts.
- Claude calls go only through claude-agent-service; tests use the fake. Grocery Chains get no live calls from this area.
