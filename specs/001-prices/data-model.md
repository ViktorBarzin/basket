# Data model: Prices

This file is the **canonical model** for Country, Chain, Store, Source, Run, Product, Product type and Price. `specs/002-receipts/data-model.md` and `specs/003-split/data-model.md` reference these tables and add their own; they never redefine them. Tables live in `src/server/db/schema.server.ts` (Drizzle, Postgres). Money is stored in minor units (pence, euro cents) as integers. Dates are calendar dates in the Country's time zone (Europe/London, Europe/Sofia).

```text
country 1─* chain 1─* store
   │          │ 1─* product *─1 product_type
   │          │          └─1─* price *─1 source 1─* run
   └─* source            store 0..1─* price
```

## country

| Field | Type | Rules |
|---|---|---|
| code | text PK | `GB` or `BG` |
| currency | text | `GBP` or `EUR` |
| time_zone | text | `Europe/London`, `Europe/Sofia` |

Seeded by migration. Every Chain, Store, Source and Price belongs to one Country through its Chain or Source.

## chain

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| country_code | text FK country | |
| slug | text | unique per country, such as `tesco`, `kaufland` |
| name | text | display name |
| loyalty_card_name | text null | `Clubcard`, `Nectar`, `More Card`, `Lidl Plus`, `Kaufland Card`; null when the Chain has no Card price |
| kzp_eik | text null | ЕИК of the company in the gov file name; unique when set |

Seeded by migration for the 11 UK Chains and the Bulgarian Chains with sources. Gov-file Chains not seeded are created on first sight from the file name.

## store

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| chain_id | uuid FK chain | |
| name | text | as shown to Shoppers |
| external_key | text null | gov file: the full `Търговски обект` string; unique per chain when set. A rename is a new Store (КЗП rule) |
| settlement_code | text null | EKATTE code (BG) |
| city | text | `London`, `София` |
| address | text null | |
| added_by_sub | text null | the Shopper who added it (UK Stores come from Shoppers: 002 receipts, 003 My stores) |
| created_at | timestamptz | |

## watched_settlement

| Field | Type | Rules |
|---|---|---|
| settlement_code | text PK | EKATTE; `68134` (Sofia) seeded |
| added_at | timestamptz | |

Gov-file Prices are written only for Stores in a watched settlement (research R7). A Store added to any My stores (003) adds its settlement and queues a backfill from the archive; if the job cannot be queued, the settlement is not added, so the next pick queues it. The backfill writes only while no kzp-file Run is open (both take the Source's advisory lock) and pg-boss retries it 6 times, 30 minutes apart. `chain_type_best.price_id_*` are set null when the backfill replaces a Price; the next `index.refresh` fills them.

## source

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| slug | text unique | `kzp-file`, `tesco-xapi`, `asda-algolia`, `lidl-gb`, `lidl-gb-leaflet`, `lidl-bg-offers`, `receipts-gb`, `receipts-bg`, ... |
| country_code | text FK country | |
| chain_id | uuid FK chain null | null for the gov file (many Chains) |
| kind | enum `in_store`, `online`, `leaflet`, `receipt` | `in_store` and `receipt` Prices are In-store prices; `online` Prices carry the "online" label |
| coverage | enum `snapshot`, `partial` | research R8 |
| transport | enum `direct`, `impersonate`, `browser`, `none` | `none`: no route (Co-op), or a receipt source |
| egress | enum `direct`, `london` | research R5; default `direct` |
| enabled | boolean | false stops scheduling |
| freshness_days | int | default 2; 14 for receipt sources; leaflet Prices use their own `valid_to` |
| max_requests | int | per run, default 400 |
| request_delay_ms | int | default 1000; 3000 for tmarketonline.bg |
| schedule | text null | pg-boss cron, in the Country's time zone; null for receipt Sources and Sources with no route |
| retired_on | date null | `2027-08-09` for `kzp-file` |
| settings | jsonb | source-specific constants (Algolia app and key, Aldi service point, M&S store id); validated by the source's zod schema |

**Derived status** (never stored): `stopped` if `retired_on` has passed or `enabled` is false; else `no_route` if `transport = none` and kind is not `receipt`; receipt sources have no Runs and are always `ok`; else from the latest finished Run: `blocked` if its outcome is `blocked`; `failing` if `failed` or `empty`; `stale` if the latest `ok` Run is older than `freshness_days`; otherwise `ok`.

## run

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| source_id | uuid FK source | |
| coverage | enum `snapshot`, `partial` | copied from the Source, so the unique index below can name snapshot Runs |
| for_date | date | the day collected (gov file: the ZIP's date) |
| started_at, finished_at | timestamptz | `finished_at` null while running |
| outcome | enum `running`, `ok`, `empty`, `blocked`, `failed` | `ok` needs at least one Price seen |
| prices_seen | int | |
| prices_changed | int | intervals opened |
| products_new | int | |
| items_skipped | int | items the adapter could not read, or that failed the engine's checks; the run goes on |
| requests_by_status | jsonb | `{"200": 180, "403": 1}`; `timeout` and `network` are keys too |
| stop_status | int null | the 401, 403 or 429 that stopped it |
| stop_reason | text null | `http_403`, `egress_unavailable`, `transport_unavailable`, `archive_unavailable`, `parse_error: ...`, `budget_exhausted` (the outcome stays `ok` or `empty`), `timeout`, `network: ...`, `abandoned` |
| archive_key | text null | bucket key of the archived file (gov ZIP, leaflet PDF) |

Unique `(source_id, for_date) where coverage = 'snapshot' and outcome <> 'ok'`: a retry of a snapshot day that did not end `ok` replaces that Run, and a Run that ended `ok` is never changed, so a failed rerun of that day leaves the day's `ok` record and freshness as they were. A rerun of a day that ended `ok` adds a Run of its own. State transitions: `running` to exactly one of the four end states. A worker that dies leaves `running`; the next run of the source marks an older `running` Run as `failed` with reason `abandoned`.

## kzp_file

| Field | Type | Rules |
|---|---|---|
| file_date | date PK | |
| archive_key | text | `kzp/<date>.zip` |
| bytes | bigint | |
| sha256 | text | |
| fetched_at | timestamptz | |
| loaded_run_id | uuid FK run null | |

One row per archived ZIP; outcome.bg-file-every-day is checked against this table.

## product_type

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| slug | text unique | |
| name_en, name_bg | text | both required; the UI shows the Shopper's language |
| unit | enum `g`, `ml`, `piece` | unit price is per kg, per L or per piece |
| band_min, band_max | numeric | size band in `unit`; `band_min <= band_max` |
| kzp_category | int null unique | 1 to 101 for seeded types |
| search_terms_en, search_terms_bg | text[] | queries for type-driven sources |
| uk_staple | boolean | always active for UK sources |
| origin | enum `seed`, `claude`, `shopper` | type.new-type-allowed |
| created_at | timestamptz | |

## product

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| chain_id | uuid FK chain | Products are per Chain, never compared across Countries |
| code | text | the Chain's own code (gov file code, Tesco TPNB, Algolia objectID) |
| name | text | as the source shows it |
| brand | text null | normalised by Claude; used by Pinned brand (003) |
| size_quantity | numeric null | in `size_unit`, per pack |
| size_unit | enum `g`, `ml`, `piece` null | null: no unit price, excluded from comparison |
| pack_count | int | default 1 |
| source_size | jsonb null | `{quantity, unit, packCount}` the origin Source's own text gave at its last run; a size change means this changed, since `size_*` may hold `types.assign`'s better reading |
| ean | text null | when the source gives one (T Market) |
| image_url | text null | product.photo: the photo address the Source gives, kept only when it is https and at most 1,000 characters (`photoUrl`, `src/lib/photo.ts`). The origin Source and the Source that gave it (`image_source_id`) replace it; another Source fills it only when it is null; a run that gives none keeps it. The browser loads it from the Chain's address; Basket never fetches it |
| image_source_id | uuid null → source | The Source that gave `image_url`, so a non-origin Source such as eBag can replace its own photo when its address changes |
| product_type_id | uuid FK product_type null | null until assigned |
| type_source | enum `rule`, `claude`, `shopper` null | `shopper` is never overwritten automatically |
| type_assigned_at | timestamptz null | |
| superseded_by | uuid FK product null | set when the same code appears with a new size |
| raw | jsonb | the source's last product record, for re-parsing |
| first_seen_run_id | uuid FK run | |

Unique `(chain_id, code)` where `superseded_by is null`. Two codes of the same Chain may share a type (edge case "same Product under two codes"). A size change creates a new Product row and points the old one at it, so the old Prices keep their unit price.

**Product type photo** (explore.photos): in one Country, the photo of the type's cheapest fresh Product. `index.refresh` ranks each type's Products with a photo once per Country and day and keeps the pick in `product_type_photo` (specs/004-explore/data-model.md): fresh first, a size inside the band, then the lowest unit price; with no fresh one, any of them. A read is one lookup (`typePhotos`, `src/server/prices/photos.server.ts`), so it never ranks every Price in Bulgaria on each call (outcome.explore-fast). Only a type the latest refresh has no row for, or whose picked Product a Shopper has since moved to another type, is ranked on the read, over its own Products.

## type_correction

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| product_id | uuid FK product | |
| from_type_id, to_type_id | uuid FK product_type | |
| shopper_sub | text | who moved it |
| created_at | timestamptz | |

Audit of type.shopper-corrects; the Product row holds the current type.

## price

| Field | Type | Rules |
|---|---|---|
| id | bigint PK | |
| product_id | uuid FK product | |
| store_id | uuid FK store null | null: applies to every Store of the Chain (most online Prices) |
| source_id | uuid FK source | gives In-store or Online |
| kind | enum `shelf`, `promo`, `card` | `card` needs the Chain's Loyalty card (price.card-needs-card) |
| amount_minor | int | `> 0` |
| may_include_card | boolean | true for gov-file Promo prices (research R7) |
| valid_from, valid_to | date null | from the source when it gives dates (promo end, leaflet week) |
| seen_from | date | first day this amount was seen |
| seen_to | date null | last day before the amount changed or the Product left a snapshot; null while open |
| last_seen_on | date null | partial sources only: last day seen |
| receipt_line_id | uuid null | receipt Prices (002): the latest Receipt line that saw this amount |
| run_id | uuid FK run null | the run that opened it |

Indexes: open rows `(product_id, coalesce(store_id, nil uuid), source_id, kind) where seen_to is null` unique (a null Store counts as one value); `(product_id, seen_from)` for history.

**Unit price** (price.unit-price) is computed, not stored: `amount_minor / (size_quantity * pack_count)` scaled to per kg, per L or per piece. Products without a size have none.

**Current Price** (one SQL function, `current_price(as_of, valid_on)`, used by every comparison; `price_status(as_of, valid_on)` returns the same open rows with `fresh` and `valid` flags, so stale rows can be shown with a label): an open row whose last sighting is fresh on `as_of` (today) and whose validity covers `valid_on` (today on the type page, the Trip date in a Split):
- last sighting is `last_seen_on` for partial sources (receipt sources are partial, so a Price from a Receipt of the last 14 days is fresh: price.receipt-is-in-store), and the source's latest `ok` Run date for snapshot sources;
- fresh when `as_of - last sighting <= freshness_days` (fresh.stale-after-limit), or for leaflets when `as_of <= valid_to`;
- valid when `valid_from <= valid_on` (or null) and `valid_on <= valid_to` (or null).

**Comparison pick** (price.in-store-wins): for a Product at a Store, a fresh In-store price (gov file or receipt at that Store) is used before any Online price; within the chosen group, the lowest eligible kind wins (Card only when the Shopper holds the card, 003). A Price from a `leaflet` Source counts for a Chain and Product type only when no Source of another kind has a fresh Price for that type (collect.lidl-both-countries, research R6).

**Size band** (price.size-band): a Product is in a comparison for its type only when `size_quantity * pack_count` lies in `band_min .. band_max`.
