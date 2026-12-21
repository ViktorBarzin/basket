# Contract: Receipt calls to claude-agent-service

Same client, endpoint and rules as `specs/001-prices/contracts/claude-calls.md`.

## receipt.read (model `sonnet`)

User message: a short instruction, then one `image_url` part per tile (`data:image/jpeg;base64,...`) in paper order. Output:

```json
{
  "chain": "Tesco", "store_name": "Tesco Express", "store_address": "…",
  "purchased_at": "2026-12-20T18:42", "currency": "GBP", "total": 23.45, "receipt_number": "4281",
  "lines": [
    {"name": "TESCO SEMI SKIM MILK 4PT", "quantity": 1, "unit": "piece", "amount": 1.75, "kind": "item", "adjusts": null},
    {"name": "CLUBCARD PRICE SAVING", "quantity": 1, "unit": "piece", "amount": -0.30, "kind": "discount", "adjusts": 0}
  ],
  "unreadable": [{"where": "bottom third, after line 14", "reason": "blurred"}]
}
```

`adjusts` is the index of the item line. Any field the model could not read is null; it must not fill one in. Amounts are decimals in the currency and are converted to minor units after validation.

## receipt.match (model `haiku`)

Input:

```json
{
  "chain": "Tesco", "country": "GB", "date": "2026-12-20",
  "types": [{"id": "…", "name": "semi-skimmed milk, 2 pints"}],
  "lines": [{"index": 0, "name": "TESCO SEMI SKIM MILK 4PT", "unit_amount": 1.75,
             "candidates": [{"id": "…", "name": "Tesco British Semi Skimmed Milk 2.272L, 4 Pints", "amount": 1.75}]}]
}
```

Output: `{"lines": [{"index": 0, "product_id": "…" | null, "type_id": "…" | null, "new_type": null | {…}}]}`. `type_id` or `new_type` is required when `product_id` is null; `new_type` has the shape in 001's `types.assign`.
