# Data model: Receipts and the Due list

Adds the tables below. Country, Chain, Store, Source, Product, Product type and Price are defined once in `specs/001-prices/data-model.md` and only referenced here. Money is in minor units. Every table here is owned by one Shopper through `owner_sub` (the OIDC `sub`), except where noted.

```text
shopper_settings (sub)
receipt 1─* receipt_tile
receipt 1─* receipt_line ─0..1 product (001) ─1 product_type (001)
                         └0..1 product_type (001)   (unmatched lines)
                         └0..1 price (001)          (matched lines, on confirm)
receipt *─0..1 store (001)
trip 1─* due_edit ─1 product_type (001)
purchase, rhythm: derived
```

## shopper_settings

| Field | Type | Rules |
|---|---|---|
| sub | text PK | the Shopper |
| language | enum `en`, `bg` | shopper.language |
| created_at | timestamptz | |

003 adds Split settings to this table.

## receipt

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| owner_sub | text | |
| status | enum | see transitions |
| chain_id | uuid FK chain null | |
| store_id | uuid FK store null | required to confirm |
| country_code | text FK country null | the Store's Country, set on confirm |
| purchased_at | timestamptz null | required to confirm |
| total_minor | int null | as printed |
| currency | text null | |
| receipt_number | text null | |
| fingerprint | text null | research R4; set on confirm |
| duplicate_of | uuid FK receipt null | |
| unreadable | jsonb | `[{where, reason}]` from the read; a line with no readable amount is listed here instead of saved |
| read_store | jsonb null | `{chain, name, address}` as read, for the Store picker and "add Store" |
| read_raw | jsonb null | the validated Claude answer, kept for re-checks |
| read_error | text null | |
| created_at, read_at, confirmed_at | timestamptz | |

Unique `(owner_sub, fingerprint) where status = 'confirmed'`.

**Transitions**:

```text
uploading --submit--> reading --read ok--> read --confirm--> confirmed
                        |                    |  \--confirm, same fingerprint--> duplicate
                        |--some parts unreadable--> unreadable --new tiles, submit--> reading
                        |                                      \--confirm what was read--> confirmed
                        \--call failed twice--> failed --submit--> reading
confirmed --edit--> confirmed   (lines stay editable: receipt.shopper-confirms)
```

`unreadable` shows the lines that were read and which parts were not; it never adds guessed lines (receipt.unreadable-said).

## receipt_tile

| Field | Type | Rules |
|---|---|---|
| receipt_id | uuid FK receipt | |
| position | int | order on the paper |
| object_key | text | `receipts/<sub>/<receiptId>/<n>.jpg` |
| sha256 | text | |
| bytes | int | at most 5 MiB |

PK `(receipt_id, position)`.

## receipt_line

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| receipt_id | uuid FK receipt | |
| position | int | |
| name | text | the shop's wording |
| quantity | numeric | `> 0`; weight in kg when `quantity_unit = 'kg'` |
| quantity_unit | enum `piece`, `kg` | |
| amount_minor | int | as printed; always negative for discounts, whatever sign was read or typed |
| kind | enum `item`, `discount`, `deposit` | |
| adjusts_line_id | uuid FK receipt_line null | discount and deposit lines only |
| product_id | uuid FK product null | match.line-to-product |
| product_type_id | uuid FK product_type null | set when `product_id` is null; required for an item line to confirm (match.line-to-type) |
| match_source | enum `claude`, `shopper`, `none` | |
| price_id | bigint FK price null | the Price this line opened or confirmed |
| edited | boolean | the Shopper changed a field |

**Effective amount** of an item line: `amount_minor` plus the amounts of lines that adjust it.

## purchase (view)

One row per `item` line of a `confirmed` Receipt, defined in SQL by migration `0007_receipts_search.sql`: `owner_sub`, `country_code`, `product_type_id` (the Product's type, else the line's), `purchased_on` (date in the Country's time zone), `size_in_type_unit` (the Product's size times pack count times quantity when the Product's unit is the type's, or the weight times 1000 for `kg` lines of a `g` or `ml` type, else null), `quantity`, `packs` (the quantity, or 1 for a `kg` line), `effective_amount_minor`, `store_id`, `receipt_id`, `receipt_line_id`. Duplicates never appear here.

## rhythm (computed)

Not stored. `rhythm(purchases)` returns `{usualSize, usualGapDays, gapPerUnitDays, lastDay, lastUnits, nextDue}` or `null` with fewer than two purchase days (research R8).

## trip

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| owner_sub | text | |
| country_code | text FK country | |
| trip_date | date | |
| status | enum `open`, `done` | at most one `open` per `(owner_sub, country_code)` |
| created_at, done_at | timestamptz | |

`open` becomes `done` when a confirmed Receipt in the same Country is dated on or after `trip_date`.

## due_edit

| Field | Type | Rules |
|---|---|---|
| trip_id | uuid FK trip | |
| product_type_id | uuid FK product_type | |
| action | enum `add`, `remove` | |
| quantity | int null | for `add` |
| created_at | timestamptz | |

PK `(trip_id, product_type_id)`; a later edit of the same type replaces the earlier one.

## Due list (computed)

For a Trip: every type whose Rhythm makes it due and not abandoned on `trip_date`, minus `remove` edits, plus `add` edits, each with the usual size, and with the last price paid per pack and its Store when no current Price exists at any Store in the Country (due.uncompared-items). Each item carries `reason` (`rhythm` or `added`) and `quantity` (1, or the added quantity). The answer is `{trip, country, currency, date, items}`; `trip` is null only for an agent's read, which makes no Trip (`/api/v1/due`, MCP `get_due_list`).
