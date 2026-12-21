# Contract: pages and server functions

Query keys: `storeKeys`, `splitKeys`, `settingsKeys`. Writes publish to the owner's `sub`. Every function calls `requireMember(getRequest())`.

## Pages

| Route | Shows | Requirements |
|---|---|---|
| `/stores` | per Country: My stores with remove; pick a Store (BG: settlement, Chain, Store; UK: Chain, known Stores, or add one); Loyalty cards as toggles; N; Minimum saving | stores.pick-per-country, stores.loyalty-cards, split.max-stores-setting, split.min-saving-setting |
| `/split` | for the open Trip of the Due list's Country: each Store with its items (product, size, quantity, kind, cost, "online", "may need a card") and total; Split total; cheapest single Store and its total; Saving; the skipped Store and what it would save; unpriced items with reasons | split.shows-saving, split.shows-sources, split.unpriced-listed, split.reports-skipped-saving |
| `/due` (002) | a pin toggle per item, with the brand picker | split.pinned-brand |

Test ids: `split-store`, `split-item`, `split-total`, `cheapest-single`, `saving`, `skipped-store`, `unpriced-item`, `my-store`, `loyalty-card`.

## Server functions (`src/server/split.functions.ts`, `stores.functions.ts`)

| Function | Input | Output |
|---|---|---|
| `listMyStores` | `{country}` | My stores, Loyalty cards, N, Minimum saving |
| `searchStores` | `{country, chainId?, settlement?, q?}` | Stores |
| `addMyStore` / `removeMyStore` | `{storeId}` | My stores; adding a BG Store watches its settlement |
| `addStore` | `{chainId, name, address}` (UK) | the Store, then added to My stores |
| `setLoyaltyCard` | `{chainId, held: boolean}` | cards |
| `setSplitSettings` | `{maxStores?: 1..5, country?, minSavingMinor?: int >= 0}` | settings |
| `setPinnedBrand` | `{productTypeId, brand: string \| null}` | the pin; null removes it |
| `brandsForType` | `{productTypeId, country}` | brands seen for the type |
| `getSplit` | `{tripId}` | `Split` (data-model.md); stores the snapshot, emits `split.opened` |
