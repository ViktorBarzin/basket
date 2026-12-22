# Data model: The Split

Adds the tables below. Country, Chain, Store, Product, Product type and Price are defined in `specs/001-prices/data-model.md`; `shopper_settings`, Trip and the Due list in `specs/002-receipts/data-model.md`. All rows here belong to one Shopper through `owner_sub`.

```text
shopper_settings (002) + max_stores
shopper_country_setting ─1 country (001)
my_store *─1 store (001)
loyalty_card *─1 chain (001)
pinned_brand *─1 product_type (001)
split_snapshot *─1 trip (002)
```

## shopper_settings (added column)

| Field | Type | Rules |
|---|---|---|
| max_stores | int | N, 1 to 5, default 2 (split.max-stores-setting) |

## shopper_country_setting

| Field | Type | Rules |
|---|---|---|
| owner_sub | text | |
| country_code | text FK country | |
| min_saving_minor | int | `>= 0`, default 500 (5 GBP or 5 EUR) (split.min-saving-setting) |

PK `(owner_sub, country_code)`. A missing row means the default.

## my_store

| Field | Type | Rules |
|---|---|---|
| owner_sub | text | |
| store_id | uuid FK store | |
| added_at | timestamptz | |

PK `(owner_sub, store_id)`. At most 20 per Shopper per Country (research R2). The Country is the Store's (stores.pick-per-country, split.only-my-stores).

## loyalty_card

| Field | Type | Rules |
|---|---|---|
| owner_sub | text | |
| chain_id | uuid FK chain | the Chain must have a `loyalty_card_name` |

PK `(owner_sub, chain_id)` (stores.loyalty-cards).

## pinned_brand

| Field | Type | Rules |
|---|---|---|
| owner_sub | text | |
| product_type_id | uuid FK product_type | |
| brand | text | compared with `product.brand` after case and space folding |

PK `(owner_sub, product_type_id)`.

## split_snapshot

| Field | Type | Rules |
|---|---|---|
| trip_id | uuid FK trip | |
| computed_at | timestamptz | |
| result | jsonb | the `Split` value below |

PK `trip_id`; each opening (`openSplit`) replaces it. `getSplit` reads without writing it.

## Split (computed value, `src/lib/split.ts`)

`getSplit`, `/api/v1/split` and the MCP tool `get_split` answer a `SplitView` (`src/server/split/split.server.ts`): `{trip, country, currency, types, myStores, split}`, where `types` names the Due list's Product types, `myStores` lists My stores in the Country with their Chain, and `split` is the value below. Its zod schema is `SplitAnswer` in `src/server/agent/registry.server.ts`.

Unpriced reasons: `no_fresh_price`, `no_size` (a fresh Price, but no pack inside the size band) and `pinned_brand_not_sold` come from the offers; when Stores disagree, `no_size` wins, and `pinned_brand_not_sold` needs every Store to say it. `only_at_skipped_store` names the Store the Minimum saving kept out. `only_at_unused_store` names the cheapest Store that prices the item when the Split does not use it because N was reached.

```ts
type Split = {
  country: "GB" | "BG"; tripDate: string; maxStores: number; minSavingMinor: number;
  stores: { storeId: string; name: string; totalMinor: number; items: SplitItem[] }[];
  totalMinor: number;
  cheapestSingle: { storeId: string; totalMinor: number; itemsCompared: number } | null;
  savingMinor: number | null;            // null with one Store in the Country
  skipped: { storeId: string; savingMinor: number; onlyPrices: string[]; onlyPricesMinor: number } | null; // onlyPrices: items only that Store prices; onlyPricesMinor: their cost there
  unpriced: { productTypeId: string; reason: "no_fresh_price" | "pinned_brand_not_sold" | "no_size" | "only_at_skipped_store" | "only_at_unused_store"; storeId?: string }[];
};
type SplitItem = { // `sizeLabel` such as "2,272 ml" or "4 x 250 g"; `costMinor` is the pack price times `quantity`
  productTypeId: string; productId: string; productName: string; sizeLabel: string;
  quantity: number; kind: "shelf" | "promo" | "card"; costMinor: number;
  online: boolean; mayIncludeCard: boolean;
};
```
