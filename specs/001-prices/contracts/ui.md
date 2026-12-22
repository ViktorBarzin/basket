# Contract: pages and server functions

Server functions are the app's private RPC (`src/server/prices.functions.ts`). One `/api` route serves agents and scripts: `GET /api/v1/sources?country=GB|BG` gives `{sources: {slug, chain, country, kind, status, lastGoodRunAt, lastOutcome, lastRunAt, stopReason}[]}` (fresh.source-status-visible); bearer tokens work there. Each calls `requireMember(getRequest())`. Query keys come from `src/lib/query-keys.ts`: `typeKeys`, `priceKeys`, `sourceKeys`. Price data is shared, so writes publish to `null`.

## Pages

| Route | Shows | Requirements |
|---|---|---|
| `/types` | search Product types by name in the Shopper's language, filtered by Country | |
| `/types/$typeId` | one row per Chain (UK) or per Store (BG, Store picker) for the type: Product name, size, unit price, kind (shelf, promo, card; card names the Loyalty card), source, date seen, labels "online", "stale", "may need a card"; ranked by unit price within the size band; Products outside the band or with no size listed apart | price.has-kind-and-source, price.card-needs-card, price.unit-price, price.size-band, price.online-labelled, price.in-store-wins, fresh.stale-after-limit |
| `/products/$productId` | name, code, Chain, size, type, price history (intervals), "Move to another type" | price.history-kept, type.shopper-corrects |
| `/sources` | each Source: Chain, Country, status, last good run, last run's outcome and stop reason | fresh.source-status-visible |

Test ids: `type-rows`, `type-row`, `type-row-other` (the same Chain's other Products), `unit-price`, `price-kind`, `card-price`, `label-card`, `label-online`, `label-stale`, `price-source`, `price-seen`, `outside-band` with `outside-row`, `stale-rows` with `stale-row`, `store-picker`, `product-name`, `price-interval`, `move-type` with `move-type-option` and `move-type-new`, `stale-reason` (one line per stale row: not seen by its partial Source for more than N days, no good run of its snapshot Source for more than N days, or an ended offer), `source-row`, `source-status`, `source-stop-reason`.

## Server functions

| Function | Input (zod) | Output |
|---|---|---|
| `searchTypes` | `{country: "GB"\|"BG", q: string}` | `{id, name, nameEn, nameBg, unit, band}[]`; the page shows the name in the Shopper's language |
| `getTypeComparison` | `{typeId, country, storeId?: uuid, date?: ISO date}` | `{type, rows: {chain, store?, product, kind, amountMinor, unitPriceMinor, unitLabel, source: {slug, kind}, seenOn, online, stale, mayIncludeCard}[], outsideBand: …[], stale: …[], stores: {id, name, …}[]}`; stale rows are a list of their own, apart from `rows`; `stores` feeds the BG Store picker (Stores in a watched settlement) and is empty for GB |
| `getProduct` | `{productId}` | product, type, history intervals |
| `moveProductType` | `{productId, toTypeId} \| {productId, newType: {nameEn, nameBg, unit, bandMin, bandMax}}` | `{productId, typeId}`; sets `type_source = 'shopper'`, writes `type_correction`, publishes `typeKeys.all`, `priceKeys.all` |
| `listSources` | `{country?}` | `{slug, chain, country, kind, status, freshnessDays, lastGoodRunAt, lastOutcome, lastRunAt, stopReason, stopStatus}[]` |

A signed-out caller gets HTTP 401 from each function: `member()` in `prices.functions.ts` sets the response status before it throws, since Start otherwise sends a thrown error inside a 200 answer.
