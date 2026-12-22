# Contract: calls to claude-agent-service

All calls go to `POST {CLAUDE_AGENT_URL}/v1/chat/completions` on the restricted pod with `Authorization: Bearer {CLAUDE_AGENT_TOKEN}`, `no_tools: true`, and a system message that states the JSON shape. The answer is `choices[0].message.content`; the client takes the first JSON value in it and validates it with zod. Research R9, R10. The client lives in `src/server/claude/client.server.ts`; 002 adds its own two calls to the same client.

One call at a time per job, at most 2 jobs at once, 180 s client timeout (the service queues behind other callers). A 503 or a timeout fails the job; pg-boss retries it once after 10 minutes.

## types.assign (model `haiku`)

Input, as the user message:

```json
{
  "chain": "Tesco", "country": "GB", "language": "en",
  "types": [{"id": "…", "name": "semi-skimmed milk, 2 pints", "unit": "ml", "band": [500, 2500]}],
  "products": [{"id": "…", "name": "Tesco British Semi Skimmed Milk 2.272L, 4 Pints", "fixed_type_id": null}]
}
```

`types` is the whole Product type list for the Country (a few hundred rows). Up to 100 `products` per call.

Output:

```json
{"products": [{
  "id": "…",
  "type_id": "…",
  "new_type": null,
  "brand": "Tesco",
  "size_quantity": 2272, "size_unit": "ml", "pack_count": 1
}]}
```

`new_type` is `{name_en, name_bg, unit, band_min, band_max, search_terms_en, search_terms_bg}` when `type_id` is null. A Product whose size cannot be read gets `size_quantity: null`. When `fixed_type_id` is set, `type_id` must equal it; when it does not, the Product keeps its fixed type and Claude's brand and size are not used.

One bad answer does not block a Chain. The good answers of a batch are written. The Products it misses, or answers with an unknown type, are asked again. An answer that does not match the schema splits the batch in halves until the bad Product is alone. A Product that still has no good answer alone is given up: it is marked assigned with the type it had, and a Shopper can move it (type.shopper-corrects). A batch takes at most 16 calls. A fault of the service (unreachable, non-200, timeout) fails the job and leaves the batch waiting. The 30-minute sweep goes on to the next Chain when one fails. Answers naming unknown ids are ignored.

## leaflet.offers (model `haiku`)

Input: one leaflet page's text (or JPEG as an `image_url` part), the leaflet's dates. Output:

```json
{"offers": [{"name": "Milbona Semi Skimmed Milk 2.272L", "price": 1.45, "was_price": null, "unit_text": "2.272L", "valid_from": "2026-12-24", "valid_to": "2026-12-30", "lidl_plus": false}]}
```

`lidl_plus` is optional: true when the price needs the Lidl Plus app, so it becomes a Card price and `was_price` the Shelf price (price.card-needs-card). The call lives in `src/server/sources/lidl-gb-leaflet/offers.server.ts` on top of the client's `completeJson`. In fixtures mode (`bun run collect --fixtures`) the answer comes from `fixtures/claude-haiku.json`, and no call is sent.
