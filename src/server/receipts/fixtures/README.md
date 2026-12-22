# Receipt fixtures

Answers of the fake claude-agent-service, in the shapes of
`specs/002-receipts/contracts/claude-calls.md`. They are made up: no real
Receipt, Store address or Shopper is in them.

| File | Call | What it holds |
|---|---|---|
| `read-tesco.json` | receipt.read | 3 Tesco lines that add up to the total |
| `read-total-off.json` | receipt.read | the same lines, 0.40 short of the total |
| `read-unreadable.json` | receipt.read | 2 lines and one unreadable part, no total |
| `read-adjustments.json` | receipt.read | a Clubcard saving, a bottle deposit and loose bananas by weight |
| `read-kaufland-bg.json` | receipt.read | Bulgarian wording in EUR, a Kaufland Card discount, a weight line |
| `match-tesco.json` | receipt.match | one Product match, one direct type and one new type for `read-tesco.json` |

`match-tesco.json` names ids as `{{product:<code>}}` and `{{type:<slug>}}`;
tests replace them with the ids of their database.
