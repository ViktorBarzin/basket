# Contract: pages, server functions and /api routes

Query keys: `receiptKeys`, `dueKeys`, `settingsKeys` in `src/lib/query-keys.ts`. All writes here publish to the owner's `sub` inside their transaction. Every handler calls `requireMember(getRequest())` and filters on the caller's `sub`.

## Pages

| Route | Shows | Requirements |
|---|---|---|
| `/receipts` | the Shopper's Receipts: date, Store, total, status, a "check total" flag | receipt.total-check |
| `/receipts/new` | take or choose photos, tiles upload with progress, then "Read" | receipt.photo-upload |
| `/receipts/$receiptId` | stacked photo tiles beside the lines; Store picker or "add Store"; each line's name, quantity, amount, kind, matched Product or type; edit, add, delete lines; unreadable parts; total difference; Confirm | receipt.reads-lines, receipt.shopper-confirms, receipt.unreadable-said, receipt.discount-lines, match.shopper-corrects |
| `/due` | the open Trip's Country switch and date; due types with usual size; manual add and remove; "not compared" items with last price and Store | due.* |
| `/settings` | language | shopper.language |

The header links Receipts and the Due list first, and Settings as an icon beside the language switch. On a phone the review page folds the photo into a "Photo" panel above the lines and keeps Confirm at the bottom of the screen.

Test ids: `receipt-lines`, `receipt-line`, `total-difference`, `unreadable-part`, `confirm-receipt`, `due-items`, `due-item`, `not-compared`, `country-switch`. The upload page has `photo-camera` (`capture="environment"`), `photo-choose` (several photos), one `tile` per tile with `data-state`, `upload-progress` and `read-receipt`.

## /api routes (raw bodies cannot go through server functions)

| Route | Method | Body | Answer |
|---|---|---|---|
| `/api/receipts` | POST | none | `201 {receiptId}`, status `uploading` |
| `/api/receipts/$receiptId/tiles` | POST | one JPEG, `content-type: image/jpeg`, at most 5 MiB, header `x-tile-position` | `201 {position, sha256}`; 409 if the Receipt is not `uploading` or `unreadable` |
| `/api/receipts/$receiptId/submit` | POST | none | `202`; queues `receipt.read`; 409 `same_photo` with `{receiptId}` when the tile hashes equal those of an earlier Receipt that was submitted and not `failed` |
| `/api/receipts/$receiptId/tiles/$position` | GET | | the JPEG, streamed; 404 unless the caller owns it |

All use `appAuth.handleApi`, so the CSRF check covers browser calls. They take a signed-in Shopper's session only: an agent's bearer token gets 403 `session_required` (research R9). Zod schemas in `src/server/receipts/api.server.ts`.

## Server functions (`src/server/receipts.functions.ts`, `due.functions.ts`)

| Function | Input | Output |
|---|---|---|
| `listReceipts` | `{cursor?}` | Receipts with status and total difference |
| `getReceipt` | `{receiptId}` | Receipt, tiles (each with its `/api` URL), lines, Store candidates, each item line's candidate Products, total difference |
| `updateLine` / `addLine` / `deleteLine` | line fields | the Receipt; sets `edited` and, for match changes, `match_source = 'shopper'` |
| `updateReceiptDetails` | `{receiptId, purchasedLocal?, totalMinor?}` | the Receipt; for a read that missed the date or total, before confirm. `purchasedLocal` is `YYYY-MM-DDTHH:mm` as printed, read in the Receipt's Country; the view gives it back the same way. `purchasedAt` (an instant) still works for pages opened before this change |
| `setReceiptStore` | `{receiptId, storeId} \| {receiptId, newStore: {chainId, name, address}}` | the Receipt; a Store of another Chain drops the old Chain's Products from the lines, keeps their Product types and queues `receipt.match` again |
| `confirmReceipt` | `{receiptId}` | `{status: "confirmed" \| "duplicate", duplicateOf?}`; writes receipt Prices for matched lines |
| `getDueList` | `{country?: "GB"\|"BG"}` | `{trip, country, currency, date, items: {type, usualSize, quantity, nextDue, reason, lastPaid, compared}[]}`; `lastPaid` is null when `compared` |
| `setTripDate` | `{tripId, date}` | the Due list |
| `editDue` | `{tripId, productTypeId, action: "add"\|"remove", quantity?}` | the Due list |
| `listChains` | none | every Chain, for "add Store" when the read found none |
| `getSettings` | none | settings; the row is made from Accept-Language on the first visit |
| `setLanguage` | `{language: "en"\|"bg"}` | settings; also sets the language cookie the server renders with |
