# Data model: Explore prices

Adds the tables, columns, functions and views below. Country, Chain, Store, Source, Run, Product, Product type and Price are defined in `specs/001-prices/data-model.md` (the canonical model); `shopper_settings`, Trip and the Due list in `specs/002-receipts/data-model.md`; `loyalty_card`, `my_store` and the Split in `specs/003-split/data-model.md`. This file references those and never redefines them. Money is in minor units; unit prices are numeric minor units per kg, per L or per piece. Research R1 to R3, R9, R12.

```text
category 1─* product_type (001) ─* product (001) ─* price (001)
category_move *─1 product_type
chain_type_best *─1 chain (001), *─1 product_type (001)      derived, per Country and day
product_type_photo *─1 product_type (001), *─1 product (001)  derived, per Country and day
agent_link (agent sub ─1 Shopper sub)
agent_link_code (Shopper sub, hashed code)
schema agent: read-only views over shared tables
```

## category (new, shared)

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | seeded rows have fixed ids; `other` is `00000000-0000-4000-8000-000000000001` |
| slug | text unique | `dairy-eggs`, `bakery`, `meat-fish`, `fruit-veg`, `drinks`, `pantry`, `frozen`, `snacks-sweets`, `household`, `personal-care`, `baby`, `other` |
| name_en, name_bg | text | both required |
| sort_order | int | grid row order |
| created_at | timestamptz | |

Seeded by migration. Shoppers do not add or rename Categories in this area (spec: changing a type's Category is the only write).

## product_type (001, added column)

| Field | Type | Rules |
|---|---|---|
| category_id | uuid FK category NOT NULL | default the `other` id (R1); seed files give each type a `category` slug; `types.assign` answers `new_type.category` (a slug), unknown slugs fall back to `other` |

**Reference quantity** (computed, not stored): `(band_min + band_max) / 2`, in kg for `g`, L for `ml`, pieces for `piece`. Used only by the Price index (R2).

## category_move (new, shared, audit)

| Field | Type | Rules |
|---|---|---|
| id | uuid PK | |
| product_type_id | uuid FK product_type | |
| from_category_id, to_category_id | uuid FK category | differ |
| shopper_sub | text | who moved it |
| created_at | timestamptz | |

The Product type row holds the current Category (category.every-type-has-one). A move writes this row and the new `category_id` in one transaction, publishes `categoryKeys.all`, `typeKeys.all` and `indexKeys.all` to `null`. It queues no `index.refresh`: the grid reads each type's Category when it reads.

## type_best (SQL function, new)

`type_best(country text, day date, store_ids uuid[])` returns one row per Chain and Product type of that Country that has at least one eligible Price on `day`:

| Column | Meaning |
|---|---|
| chain_id, product_type_id | |
| best_unit_no_card | lowest unit price from Shelf and Promo Prices without `may_include_card` |
| price_id_no_card, product_id_no_card | the Price and Product behind it |
| best_unit_with_card | lowest unit price from all kinds, Card and `may_include_card` Promo included |
| price_id_with_card, product_id_with_card | |
| store_count | Stores in scope with an eligible Price |

Eligible: the Price is chosen by 001's comparison pick from `current_price(day, day)` (fresh, valid, In-store before Online, a `leaflet` Price only when no other kind is fresh for the type), its Product has a size, and `size_quantity * pack_count` is inside the type's band (price.size-band; spec edge case "size outside the band"). `store_ids` null means every Store of the Chain and Chain-wide Prices; otherwise those Stores and Chain-wide Prices. Either `best_*` may be null when only the other variant exists.

## chain_type_best (new, derived, shared)

| Field | Type | Rules |
|---|---|---|
| country_code | text FK country | |
| day | date | in the Country's time zone |
| chain_id | uuid FK chain | |
| product_type_id | uuid FK product_type | |
| best_unit_no_card, best_unit_with_card | numeric(14,4) null | at least one is set |
| price_id_no_card, price_id_with_card | bigint FK price null | |
| product_id_no_card, product_id_with_card | uuid FK product null | |
| store_count | int | |
| computed_at | timestamptz | |

PK `(country_code, day, chain_id, product_type_id)`. Written only by `index.refresh`: delete the Country and day, then insert from `type_best(country, day, null)`, in one transaction. Never edited by hand. Size: about 25 Chains by a few hundred types per Country per day, a few million rows a year.

## product_type_photo (new, derived, shared)

| Field | Type | Rules |
|---|---|---|
| country_code | text FK country | |
| day | date | in the Country's time zone |
| product_type_id | uuid FK product_type | |
| product_id | uuid FK product | the Product whose photo the type shows (explore.photos) |

PK `(country_code, day, product_type_id)`. Written only by `index.refresh`, in the same transaction as `chain_type_best`: delete the Country and day, then insert one row per type that has a Product with a photo in the Country. The pick: a Product with a fresh Price (`current_price(day, day)`) first, then a size inside the band, then the lowest unit price (a price anyone pays before a Card price), then the Product id; with no fresh one, any Product of the type with a photo. A read takes the latest day up to the asked day and joins `product.image_url`, so it never ranks Prices. Only a type with no row there, such as one whose first photo came after the refresh, is ranked on the read, the same way, over its own Products. Size: a few hundred rows per Country per day.

## Price index (computed, not stored)

From `chain_type_best` (or from `type_best` live when the View names Stores), per Category K and Chain c, applying research R2:

```ts
type PriceIndexRow = {
  country: "GB" | "BG"; day: string;            // ISO date
  category: string; categoryName: string;        // slug, Shopper's language
  chain: string; chainName: string;              // chain key, such as "gb-tesco"
  typesPriced: number; typesInCategory: number;  // coverage: "12 of 15"
  ranked: boolean;                               // coverage >= minCoverage and >= 3 shared types; totalMinor is set
  sharedTypes: number;                           // same for every Chain of the Category
  shared: string[];                              // those types' slugs, sorted; the Index's drill-down filters Prices to them
  totalMinor: number | null;                     // sum over shared types, rounded once; null when not ranked
  vsCheapestPct: number | null;                  // 0 for the cheapest
  rank: number | null;                           // 1 = cheapest; null unless 2 or more Chains are ranked
  cheapest: boolean;
  usesCardPrices: boolean;                       // a Card or card-folded Promo price is in the total
  currency: "GBP" | "EUR";
};
```

Type value = `best_unit × reference quantity`, using `best_unit_with_card` when the View has `cards: true` and the Shopper holds c's Loyalty card (`loyalty_card`, 003), else `best_unit_no_card`. Ties share a rank. Stale Prices never enter (001's `current_price`).

## Chain key

Chains are named in Views, URLs, the API and CSV by `<country code in lower case>-<slug>`, such as `gb-tesco`, `bg-lidl`, since 001's `chain.slug` is unique only per Country. Not stored; built from `country_code` and `slug`.

## Explore Price row (computed)

The `prices` answer and the base of `groups` and `pivot`, one row per Price interval (contracts/view.md has the zod schema):

`priceId, country, currency, chain, chainName, storeId, storeName, category, type, typeName, typeNameBg, productId, productName, brand, sizeLabel, kind, amountMinor, unitPriceMinor, unit, source, sourceKind, online, mayIncludeCard, needsCard, seenFrom, seenTo, lastSeen, stale, suspect`

`stale` is as of today, by 001's freshness rule. `suspect` is true when `unitPriceMinor` is more than 10 times above or below the median unit price of the Product type's open Prices in the Country and unit (at least 3 of them); the median ignores the View's other filters, so a Price is suspect in every View or in none (explore.suspect-prices). The page's "Seen" column shows `lastSeen` (the day the type page shows), sorted by the `lastSeen` sort key; `seenFrom` is its tooltip. `unitPriceMinor` and `unit` are null for a Product with no size.

## agent_link (new, per Shopper)

| Field | Type | Rules |
|---|---|---|
| agent_sub | text PK | the service account's OIDC `sub`; one Shopper per agent |
| owner_sub | text | the Shopper it acts for |
| agent_username | text | `preferred_username` at link time, shown on `/agents` |
| created_at | timestamptz | |
| last_used_at | timestamptz null | updated at most once an hour |

A new link for the same `agent_sub` replaces the old one. The Shopper deletes it on `/agents`. Writes publish `agentKeys.all` to the owner's `sub`.

## agent_link_code (new, per Shopper)

| Field | Type | Rules |
|---|---|---|
| code_hash | text PK | SHA-256 of the 8-character code (Crockford base32, no 0/O/1/I) |
| owner_sub | text | |
| expires_at | timestamptz | created + 10 minutes |
| used_at | timestamptz null | set once; a used or expired code answers `link_code_invalid` |
| used_by_sub | text null | |

At most 3 unused codes per Shopper; a fourth replaces the oldest.

**Shopper resolution** (`resolveShopper(user)` in `src/server/agent/shopper.server.ts`): `user.via === "token"` and an `agent_link` row for `user.sub` gives that row's `owner_sub` and `linked: true`; otherwise the caller's own `sub` and `linked: false` for a token, or the session user as today.

## schema `agent` (read-only views, new)

Created by the migration; contracts/sql-views.md lists every column.

| View | Over | Left out |
|---|---|---|
| `agent.countries` | country | |
| `agent.chains` | chain, with `key` | `kzp_eik` |
| `agent.stores` | store, with chain key | `added_by_sub`, `external_key` |
| `agent.sources` | source, with derived status | `settings` |
| `agent.categories` | category | |
| `agent.product_types` | product_type, with category slug and reference quantity | `search_terms_*` |
| `agent.products` | product, with chain key and type slug | `raw`, `first_seen_run_id` |
| `agent.prices` | price, with unit price, `online`, `stale` today, chain key, type and category slugs | `receipt_line_id`, `run_id` |
| `agent.current_prices` | `current_price(today, today)` as rows of `agent.prices` | |
| `agent.price_index_inputs` | chain_type_best, with chain key, type and category slugs, reference quantity | |

`GRANT USAGE ON SCHEMA agent` and `SELECT ON ALL TABLES IN SCHEMA agent` to `basket_agent_ro`, only when that role exists (research R12). No per-Shopper table (receipts, Due list, Trips, My stores, Loyalty cards, Splits, agent links) is in the schema.

## Indexes added

`product(product_type_id)`, `product_type(category_id)`, `price(product_id) where seen_to is null`, `price(seen_from, seen_to)`, `chain_type_best(country_code, day)` (the PK prefix), `agent_link(owner_sub)`, `agent_link_code(owner_sub)`. Indexes 001 already defines are not repeated.

## Migrations

Generated with `bun run db:generate` and kept additive: new tables, a new column with a default, new indexes, a SQL migration for `type_best` and the `agent` views. The `category` seed and the backfill of `category_id` from the seed files' slugs run in the same migration as the column.
