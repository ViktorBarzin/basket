# Quickstart: Receipts and the Due list

Prerequisites and the local check line are the same as `specs/001-prices/quickstart.md`. Shapes are in `data-model.md` and `contracts/`.

## Scenario checks (no live Claude calls)

Tests use a fake claude-agent-service that answers from saved JSON in `src/server/receipts/fixtures/` and a local S3 stand-in for tiles. Saved answers are captured once from real Receipts (below) and then reused.

| Story | Run | Expect |
|---|---|---|
| 1, photograph a Receipt | `bun run test:e2e -g receipt` uploads `e2e/fixtures/tesco-receipt.jpg` as `DEV_USER=a` | tiles stored under `receipts/a/`; lines with name, quantity, amount; Store, date, total shown; editing a line keeps the edit after reload; a fixture whose lines miss the total by 0.40 shows `total-difference` 0.40; submitting the same Receipt again ends `duplicate` and the Purchase count does not change |
| 1, unreadable | fixture answer with an `unreadable` part | the page names the part and asks for a new photo; no invented line |
| 2, Due list | `bun test src/server/due` with Purchases of milk every 6 to 8 days, the last 7 days ago | milk is due today; a type bought once is not; an added and a removed item stay so after reload |
| 3, Countries apart | seed 3 weeks of London Purchases and older Sofia Purchases for one Shopper | the Sofia Due list uses Sofia Purchases only; with the latest Receipt from Sofia, `/due` opens on Sofia and switches to London |
| 4, unpriced items | a confirmed line with no Product match, type "bakery bread" | on the Due list with last price paid and Store, marked `not-compared` |
| Ownership | sign in as `a` and `b` | `b` gets 404 for `a`'s Receipt, tiles and Due list |

The Rhythm rules (rhythm.*, due.drops-abandoned) are pure-function tests in `src/lib/rhythm.test.ts`, one per requirement ID.

## Live checks (after deploy)

1. On the iPhone, open https://basket.viktorbarzin.me/receipts/new, photograph a real Tesco Receipt and time it from shutter to Confirm (outcome.receipt-under-1min). Check with `homelab ios shot`.
2. Compare each read line with the paper. Over the 30-receipt test set from at least 4 Chains, count lines with the right amount and lines needing no edit (outcome.lines-read-right).
3. `homelab k8s db basket -- "select status, count(*) from receipt group by 1"` shows no `failed` rows.
4. Each Receipt costs two Claude calls; `homelab logs query '{namespace="basket", container="worker"} |= "receipt."'` shows their durations.
