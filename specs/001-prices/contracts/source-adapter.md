# Contract: source adapter

Every price source is one module under `src/server/sources/<slug>/` exporting a `SourceAdapter`. The run engine (`src/server/collect/run.server.ts`) owns scheduling, the request budget, the Run record and writing Prices; an adapter only turns responses into observations. Research R4, R8, R12.

```ts
type Transport = "direct" | "impersonate" | "browser";

interface SourceHttp {
  /** One attempt. Throws SourceBlocked on 401, 403 or 429 and refuses every later call in this run. */
  request(req: { url: string; method?: "GET" | "POST" | "PUT"; headers?: Record<string, string>; body?: string; cookies?: Record<string, string> }): Promise<{ status: number; body: Uint8Array; headers: Record<string, string> }>;
}

interface Observation {
  product: { code: string; name: string; brand?: string; sizeText?: string; ean?: string; raw: unknown };
  storeKey: string | null;          // null: whole Chain; else store.external_key
  chainKey?: string;                // gov file only: which Chain the row belongs to
  kind: "shelf" | "promo" | "card";
  amountMinor: number;
  validFrom?: string; validTo?: string;   // ISO dates
  mayIncludeCard?: boolean;
  typeHint?: { productTypeId: string; fixed: boolean }; // fixed: gov category
}

interface SourceAdapter<Settings> {
  slug: string;
  settings: z.ZodType<Settings>;
  transport: Transport;
  coverage: "snapshot" | "partial";
  /** Yields observations; may be called with the active types for type-driven sources. */
  collect(ctx: { http: SourceHttp; settings: Settings; forDate: string; activeTypes: ActiveType[]; archive: Archive; signal: AbortSignal }): AsyncIterable<Observation>;
}
```

Rules every adapter keeps:
- No retries and no second request for the same item in a run (collect.one-attempt-per-run).
- A parse failure of one item is skipped and counted; a response that does not match the adapter's zod schema at all ends the run `failed` with `parse_error`.
- Each adapter ships saved responses in `fixtures/` and a parser test per fixture. Tests run with a fixture transport; no test sends a live request.
- A new source is a new row in `source` (migration) plus its adapter; nothing else changes.

## Run engine results

At the end of a run the engine writes the Run (`data-model.md`), opens and closes Price intervals in one transaction per 5,000 observations, queues `types.assign` for new Products, and publishes `invalidate` with `priceKeys.all` and `sourceKeys.all` to topic `null`.
