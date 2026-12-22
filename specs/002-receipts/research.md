# Research: Receipts and the Due list

Phase 0 for `specs/002-receipts/spec.md`. The stack, the worker, the Claude client, the bucket and the Price model are settled in `specs/001-prices/research.md` (R1, R2, R10, R14) and `specs/001-prices/data-model.md`; this file covers only what Receipts add. Sources: the spec, `GLOSSARY.md`, `~/code/plans/2026-12-21-grocery-compare-receipts-feasibility.md`, claude-agent-service and book-search's photo reader.

## R1. Taking the photo

**Decision**: The receipt page uses `<input type="file" accept="image/*" capture="environment">`. In the browser, the photo is decoded with `createImageBitmap`, and a receipt taller than 1.5 times its width is cut into vertical **tiles** with 10% overlap, each re-encoded as JPEG (quality 85, long edge at most 1568 px). A Shopper may add more photos for a long Receipt; their tiles follow in order. Each tile is uploaded as the raw request body to `POST /api/receipts/$receiptId/tiles` and stored in the `basket` bucket at `receipts/<sub>/<receiptId>/<n>.jpg`. The stored tiles are the Receipt's photo (receipt.keeps-photo); the receipt page shows them stacked.

**Rationale**: book-search sends Claude a JPEG with a 1568 px long edge (`book-search/backend/photo.py`), the size vision input is scaled to, and converts HEIC first because the service cannot decode it. A whole receipt scaled to 1568 px tall makes its print unreadable; tiles keep the print at full width. Doing it in the browser needs no image library on the distroless Bun server, and Safari decodes HEIC itself. Raw-body uploads follow the stack guide's streaming `/api/files` route.

**Alternatives**: One full photo resized on the server (needs `sharp` or similar in the image); one photo at 1568 px (unreadable on long receipts).

## R2. Reading the Receipt

**Decision**: Upload ends with `POST /api/receipts/$receiptId/submit`, which queues pg-boss job `receipt.read`. The worker sends all tiles in order, as `image_url` parts, in one call to claude-agent-service chat completions, model `sonnet`, `no_tools: true` (`contracts/claude-calls.md`). The system message requires: read only what is printed, never guess a line, list each part it could not read with where it is, mark discount, saving and deposit lines and the line each belongs to, and give the Store, date and time, total, currency and receipt number. The answer is zod-validated; the Receipt moves to `read` or `unreadable` and the owner's tabs are told through realtime.

The submit route queues the job through a send-only pg-boss on the web pod's own pool (`fromBunSql`, no supervise, schedule, migrate or instance row), so it opens no connection beyond the 5-per-pod budget; the worker creates the queues. A failed call is tried once more inside the job; a second failure, or any other error, ends `failed`, never stuck in `reading`. A job that ends without its handler, because a deploy stopped the worker or the job passed its expiry, goes to the `receipt.read-lost` dead-letter queue, whose handler ends the Receipt `failed` as well.

**Rationale**: receipt.reads-lines and receipt.unreadable-said. The receipts report measured LLM vision far above Tesseract on line items (0.837 F1 for a small model against 0.115 for Tesseract plus rules). Sonnet is the service's default and book-search's choice for photos. Latency is measured on the 30-receipt test set (outcome.lines-read-right); if the median read takes over 30 s, the same harness tries `haiku` and the faster model that still meets the outcome is kept.

**Alternatives**: Tesseract `bul` (text only, weak on line structure); a local Qwen2.5-VL (lower F1 in the report, needs GPU time).

## R3. Store and Country

**Decision**: The read gives a Chain name, Store name and address, and currency. The Chain is matched by name within the Country the currency gives. The Store is matched with `pg_trgm` similarity on name and address among that Chain's Stores; a match above 0.6 is preselected. Below that, the Shopper picks a Store or adds one (Chain, name, address) before saving. The Country of the Receipt is the Store's.

**Rationale**: Edge case "a Store Basket does not know yet". Bulgarian Stores come from the gov file with full addresses; UK Stores exist only once a Shopper adds them (001 data model, `store.added_by_sub`). `pg_trgm` is a trusted extension the app role may create.

## R4. Duplicates

**Decision**: Two guards. Each tile's SHA-256 is stored; a tile set equal to an earlier Receipt's is refused at submit with a link to that Receipt. On confirm, a **fingerprint** `(chain, purchased_at to the minute, total, receipt number when printed)` is computed; a confirmed Receipt of the same Shopper with the same fingerprint marks the new one `duplicate`, and its lines never become Purchases (receipt.no-duplicates). A partial unique index on `(owner_sub, fingerprint) where status = 'confirmed'` enforces it.

**Rationale**: A second photo of the same paper has different bytes, so the fingerprint carries the rule; the hash only saves a Claude call for the same file.

## R5. Discounts, deposits and weight lines

**Decision**: Lines have a kind: `item`, `discount` or `deposit`. A discount or deposit line points at the item it belongs to (`adjusts_line_id`); the item's **effective amount** is its own amount plus those lines. Only `item` lines become Purchases (receipt.discount-lines). A loyalty discount ("Clubcard Price", "Kaufland Card") makes the matched Price a Card price at the effective amount, and the printed amount a Shelf price. A weight line has `quantity_unit = 'kg'` and its weight as quantity.

**Rationale**: Edge cases in the spec; the 001 Price model has Shelf, Promo and Card kinds.

## R6. Total check

**Decision**: `difference = total - sum(effective amounts of item lines) - sum(discount and deposit lines not attached to an item)`. A discount for the whole basket then counts as printed. Any non-zero difference flags the Receipt with the amount, on the review page and in the Receipt list (receipt.total-check). The flag clears when edits make it zero; the Shopper may still save with a difference.

## R7. Matching lines

**Decision**: After a read, job `receipt.match` builds, for each item line, up to 8 candidate Products of the Receipt's Chain: those with a Price at that Store or for the whole Chain within 7 days of the Receipt date whose amount equals the line's unit amount, then the closest names by `pg_trgm`. One `haiku` call per Receipt gets, per line, a candidate id or `none`, and a Product type (from the Country's type list, or a new one) for every line (`contracts/claude-calls.md`). A matched line sets `product_id`, and its type is the Product's. An unmatched line keeps a direct `product_type_id`. The Shopper can change either (match.shopper-corrects); a changed line keeps `match_source = 'shopper'`.

A non-loyalty discount makes the matched Price a Promo price at the effective amount. A Receipt older than the open receipt Price for the same Product, Store and kind changes nothing there, so a late photo never moves a current Price back.

On confirm, each matched line writes its In-store price into the `receipts-<country>` Source through the 001 interval writer (match.receipt-price, price.receipt-is-in-store). Unmatched lines write no Price: they are priced only from the Shopper's own Receipts (US4).

**Rationale**: Bulgarian receipt lines print short names and no codes (receipts report, section 3); the gov file narrows candidates to one Store on one day, and an exact amount match then picks the row. UK lines match chain-wide Online prices the same way. One call per Receipt keeps Claude calls to two per Receipt.

**Privacy note**: a Price from a Receipt is shared data (001), but it records only Product, Store, amount and date; the UI labels it "from a receipt" and never names the Shopper.

## R8. Rhythm

**Decision**: A pure TypeScript function, `rhythm(purchases)`, per Shopper, Product type and Country (rhythm.per-shopper-per-country), computed on read, never stored:
1. Merge Purchases on the same day; each Purchase's **units** are its quantity in the type's unit divided by the Shopper's usual size (the median pack size they bought of this type).
2. With fewer than two purchase days there is no Rhythm (rhythm.needs-two-purchases).
3. `usual_gap` is the median of the day gaps between purchase days; `gap_per_unit` is the median of each gap divided by the units bought at its start.
4. `next_due = last_day + gap_per_unit * last_units` (rhythm.quantity-aware: 2 packs push it out twice as far).
5. A type is due for a Trip when `next_due <= trip_date`, and abandoned when `trip_date - next_due > 2 * usual_gap` (due.drops-abandoned).

**Rationale**: The spec's Assumptions say a typical gap is enough. The median resists a skipped week or a holiday. TypeScript, since this is a few medians, not numeric work.

**Alternatives**: Mean gap (pulled by one long gap); exponential smoothing (more state for no stated outcome).

## R9. Trips and the Due list

**Decision**: A Trip is created when the Shopper opens the Due list for a Country with no open Trip, dated today, and the Shopper can change its date. The Due list is the due types from R8 for that Country on the Trip date, in the usual size, plus the Trip's manual edits (`due_edit`: add or remove, kept for the Trip: due.manual-edits-kept). A confirmed Receipt in the Trip's Country dated on or after the Trip date closes the Trip. The Country defaults to the Country of the Shopper's latest Receipt (due.country-of-trip). Due items with no current Price at any Store show the last price paid and its Store, marked "not compared" (due.uncompared-items).

## R10. Language and access

**Decision**: `shopper_settings.language` (`en` or `bg`), defaulted from `Accept-Language` on first sign-in. UI strings live in one typed dictionary, `src/lib/i18n.ts`, with both languages required by the type; Product types show `name_en` or `name_bg`. Receipt lines keep the shop's wording. Sign-in is invite-only through `signup_mode = "request"` and the admin's approval (shopper.invite-only). Basket sends nothing outside the app (shopper.no-notifications).

The server renders each page in the language of the `basket-lang` cookie that 001 added. With no cookie yet, a signed-in Shopper gets the language of their `shopper_settings` row, made from `Accept-Language` on the first visit. `/settings` writes both.

**Rationale**: Two languages and a few dozen strings do not need an i18n library.

## R11. Ownership

**Decision**: Receipts, lines, Trips and Due list edits carry `owner_sub`; every query filters on the caller's `sub` from `requireMember`, and the tile route checks the key prefix `receipts/<sub>/`. Realtime events for these publish to the owner's `sub` (shopper.own-data). Tests sign in two Shoppers and check each sees only their own Receipts, photos and Due list.
