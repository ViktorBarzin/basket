# Contract: pages and server functions

Query keys: `storeKeys`, `splitKeys`, `pinKeys` (`src/lib/query-keys.ts`). `splitKeys` and `pinKeys` sit under `dueKeys`, so every Due list write and every pin write also refreshes an open Split. Store, card and settings writes publish `storeKeys.all` and `splitKeys.all`; pin writes publish `dueKeys.all`; all to the owner's `sub`. Every function calls `requireMember(getRequest())` (through `sessionShopper()`).

## Pages

| Route | Shows | Requirements |
|---|---|---|
| `/stores` | per Country: My stores with remove; pick a Store (BG: settlement, Chain, Store; UK: Chain, known Stores, or add one); Loyalty cards as toggles; N; Minimum saving | stores.pick-per-country, stores.loyalty-cards, split.max-stores-setting, split.min-saving-setting |
| `/split` | for the open Trip of the Due list's Country: each Store with its items (product, size, quantity, kind, cost, "online", "may need a card") and total; Split total; cheapest single Store and its total; Saving; the skipped Store, what it would save, and the items only it prices with their cost there; unpriced items with reasons | split.shows-saving, split.shows-sources, split.unpriced-listed, split.reports-skipped-saving, split.reports-skipped-items |
| `/due` (002) | a pin toggle per item, with the brand picker | split.pinned-brand |

Test ids: `split-store`, `split-item`, `split-total`, `cheapest-single`, `saving`, `skipped-store`, `unpriced-item`, `my-store`, `loyalty-card`. Also: `split-store-total`, `saving-amount`, `no-saving` (one Store in the Country), `items-compared` ("on k of n items"), `split-no-stores`, `label-online`, `label-may-need-card`; on `/stores` `my-store-remove`, `store-option`, `pick-settlement`, `pick-chain`, `pick-search`, `new-store-*`, `max-stores`, `min-saving`; on `/due` `pin-toggle`, `pinned-brand`, `pin-brand`.

## Server functions (`src/server/split.functions.ts`, `stores.functions.ts`)

| Function | Input | Output |
|---|---|---|
| `listMyStores` | `{country}` | My stores, Loyalty cards, N, Minimum saving |
| `searchStores` | `{country, chainId?, settlement?, q?}` | Stores, at most 50 |
| `listSettlements` | `{country}` | towns with Stores, by EKATTE code, for the BG picker |
| `addMyStore` / `removeMyStore` | `{storeId}` | My stores; adding a BG Store watches its settlement |
| `addStore` | `{chainId, name, address}` (UK) | the Store, then added to My stores |
| `setLoyaltyCard` | `{chainId, held: boolean}` | cards |
| `setSplitSettings` | `{maxStores?: 1..5, country?, minSavingMinor?: int >= 0}` | settings |
| `setPinnedBrand` | `{productTypeId, brand: string \| null}` | the pin; null removes it |
| `brandsForType` | `{productTypeId, country}` | brands seen for the type |
| `listPinnedBrands` | none | the Shopper's pins |
| `getSplit` (GET) | `{tripId}` | `SplitView` (data-model.md); writes nothing, so refetches are free |
| `openSplit` (POST) | `{tripId}` | `{opened: true}`; sent once when `/split` opens a Trip: stores the snapshot, emits `split.opened` |

## Agents (004 agent.tools)

GET `/api/v1/split?country=` and the MCP tool `get_split` (`{country?}`) answer the same `SplitView` for the linked Shopper, computed by `splitForCountry` without making a Trip, writing a snapshot or sending `split.opened`. An unlinked token gets 409 `agent_not_linked`.
