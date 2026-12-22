# Contract: source adapter

Every price source is one module under `src/server/sources/<slug>/` exporting a `SourceAdapter`. The run engine (`src/server/collect/run.server.ts`) owns scheduling, the request budget, the Run record and writing Prices; an adapter only turns responses into observations. Research R4, R8, R12.

```ts
type Transport = "direct" | "impersonate" | "browser";

interface SourceHttp {
  /** One attempt. Throws SourceBlocked on 401, 403 or 429 and refuses every later call in this run. */
  request(req: { url: string; method?: "GET" | "POST" | "PUT"; headers?: Record<string, string>; body?: string; cookies?: Record<string, string> }): Promise<{ status: number; body: Uint8Array; headers: Record<string, string> }>;
}

interface Observation {
  product: { code: string; name: string; brand?: string; sizeText?: string; ean?: string; imageUrl?: string; raw: unknown };
                                    // imageUrl: the photo address the Source already sends (product.photo); no extra request
  storeKey: string | null;          // null: whole Chain; else store.external_key
  chainKey?: string;                // gov file only: which Chain the row belongs to
  kind: "shelf" | "promo" | "card";
  amountMinor: number;
  validFrom?: string; validTo?: string;   // ISO dates
  mayIncludeCard?: boolean;
  typeHint?: { productTypeId: string; fixed: boolean }; // fixed: gov category
  store?: { name: string; settlementCode?: string; city: string; address?: string }; // first sighting of storeKey
  chainName?: string;               // gov file only: names a Chain first seen by chainKey
}

interface SourceAdapter<Settings> {
  slug: string;
  settings: z.ZodType<Settings>;
  transport: Transport;
  coverage: "snapshot" | "partial";
  /** Yields observations; may be called with the active types for type-driven sources. */
  collect(ctx: { http: SourceHttp; settings: Settings; forDate: string; activeTypes: ActiveType[]; archive: Archive; signal: AbortSignal; skip(reason: string): void }): AsyncIterable<Observation>;
  /** The fixtures/ file that answers a request, or null (the fixture transport answers 404). */
  fixtureKey(req: HttpRequest): string | null;
  /** Browser sources: opens a context on chrome-service; the engine closes it at the end of the run. */
  openBrowser?(cdpUrl: string, signal: AbortSignal): Promise<BrowserSession>;
}
```

The types live in `src/server/sources/types.server.ts`. Each adapter is listed in one of the four group files under `src/server/sources/groups/` (`uk-direct`, `uk-fingerprint`, `uk-browser`, `bg`), which `src/server/sources/registry.server.ts` reads. The Source's `transport` column, not the adapter's, picks the live transport.

Rules every adapter keeps:
- No retries and no second request for the same item in a run (collect.one-attempt-per-run).
- A parse failure of one item is skipped and counted (`ctx.skip`, `run.items_skipped`); a response that does not match the adapter's zod schema at all (throw the ZodError or `ParseError`) ends the run `failed` with `parse_error`.
- Each adapter ships saved responses in `fixtures/` and a parser test per fixture. Tests run with a fixture transport; no test sends a live request.
- A photo address comes from the response the adapter already reads (product.photo). An adapter never sends a request only for a photo. The engine keeps an address only when `photoUrl` (`src/lib/photo.ts`) accepts it: https, at most 1,000 characters.
- A new source is a new row in `source` (migration) plus its adapter; nothing else changes.

## Run engine results

At the end of a run the engine writes the Run (`data-model.md`), opens and closes Price intervals in one transaction per 5,000 observations, queues `types.assign` for new Products, and publishes `invalidate` with `priceKeys.all` and `sourceKeys.all` to topic `null`.
