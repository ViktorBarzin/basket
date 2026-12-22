# Contract: the View

One zod schema, `ViewSchema` in `src/lib/view.ts` (pure, safe for the browser). Three places parse it and one function answers it (research R4):

| Surface | Parses | Calls |
|---|---|---|
| `/explore` search params | `parseViewLenient` (bad keys fall back to defaults, listed in `ignored`) | `runViewFn` server function |
| `POST /api/v1/query` body, `GET /api/v1/export.csv?view=` | `ViewSchema` strict, or `{link}` through Router's `parseSearch` then strict | `runView` |
| MCP `query_prices`, `get_price_index` | the same zod object as `inputSchema` | `runView` |

All three call `runView(db, shopper, normaliseView(view))` in `src/server/explore/run-view.server.ts` and return the same `ViewAnswer`. The schema has no `.transform()`, so `z.toJSONSchema` describes it exactly (research R10).

## ViewSchema

```ts
const Field = z.enum(["country", "chain", "store", "category", "type", "product", "brand", "kind", "source", "sourceKind"]);

const ViewSchema = z.object({
  show: z.enum(["index", "prices", "groups", "pivot"]).default("index"),
  countries: z.array(z.enum(["GB", "BG"])).max(2).optional(),       // absent: both
  chains: z.array(ChainKey).max(50).optional(),                    // "gb-tesco"
  stores: z.array(z.uuid()).max(50).optional(),
  categories: z.array(Slug).max(20).optional(),
  types: z.array(Slug).max(50).optional(),
  brands: z.array(z.string().min(1).max(80)).max(20).optional(),
  kinds: z.array(z.enum(["shelf", "promo", "card"])).optional(),
  sources: z.array(Slug).max(30).optional(),
  sourceKinds: z.array(z.enum(["in_store", "online", "leaflet", "receipt"])).optional(),
  q: z.string().max(80).optional(),                                // name contains, bg or en
  when: z.union([z.literal("current"), z.object({ from: IsoDate, to: IsoDate })]).default("current"),
  day: IsoDate.optional(),                                         // index only; default today in the Country
  stale: z.enum(["include", "exclude", "only"]).default("include"), // prices, groups, pivot
  suspect: z.enum(["exclude", "include", "only"]).default("exclude"), // prices, groups, pivot (explore.suspect-prices)
  cards: z.boolean().default(false),                               // "my cards"
  minCoverage: z.number().min(0).max(1).default(0.5),              // index only
  groupBy: z.array(Field).min(1).max(3).optional(),                // groups only
  pivot: z.object({ rows: Field, cols: Field, value: z.enum(["min", "median", "max", "count"]).default("min") }).optional(),
  sort: z.array(z.object({ by: SortKey, dir: z.enum(["asc", "desc"]) })).max(3).optional(),
  pageSize: z.number().int().min(1).max(500).default(100),
  cursor: z.string().max(2000).optional(), // a prices cursor holds the last row's sort values
});
```

`Slug` is `^[a-z0-9-]{1,60}$`; `ChainKey` is `^(gb|bg)-[a-z0-9-]{1,60}$`; `IsoDate` is `YYYY-MM-DD`. `SortKey` is a Field, or `unitPrice`, `amount`, `seenFrom`, `lastSeen`, `count`, `min`, `median`, `max`, `total`, `rank`. Each key has a `.describe()` text; those texts are the field descriptions in OpenAPI and MCP.

Refinements (strict parse answers 400 `invalid_view` with the zod issue path):
- `show: "groups"` needs `groupBy`; `show: "pivot"` needs `pivot` with `rows` different from `cols`.
- `show: "index"` needs exactly one Country.
- `when.from <= when.to`, and at most 400 days apart.

## normaliseView (pure, `src/lib/view.ts`)

Applied after parsing, before any query, and returned in every answer:
1. With more than one Country in scope (no `countries`, or two), `country` is put first in `groupBy`, the pivot's rows become `country` then the rows field, and `{by: "country", dir: "asc"}` is put first in `sort` (explore.no-cross-country-sums).
2. Default sort: `index` by category order then rank; `prices` by `unitPrice asc`; `groups` by `min asc`; `pivot` by row key.
3. Arrays are de-duplicated and sorted, so two links that mean the same view compare equal.
4. Keys that do not apply to `show` are dropped (for example `groupBy` on `prices`).

## ViewAnswer

```ts
type ViewAnswer = {
  view: View;                         // normalised
  show: View["show"];
  columns: { key: string; label: string; type: "text" | "money" | "unitMoney" | "int" | "pct" | "date" | "bool" }[];
  rows: Row[];                        // PriceIndexRow | PriceRow | GroupRow | PivotCell, by show
  nextCursor: string | null;
  cardsHeld: string[];                // chain keys whose card the Shopper holds; [] when not linked
  emptiedBy: FilterKey | null;        // set only when rows is empty (spec edge case)
  ignored: string[];                  // URL keys the lenient parse dropped; [] on the API
  asOf: string;                       // ISO timestamp the answer was computed
};
```

- `PriceIndexRow`: data-model.md, "Price index".
- `PriceRow`: data-model.md, "Explore Price row".
- `GroupRow`: `{ key: Record<Field | "unit", string | null>, label: Record<…, string>, labelBg: Record<…, string>, count, minUnit, medianUnit, maxUnit, unit, currency }`.
- `PivotCell`: `{ row: Record<Field, string>, col: string, rowLabel, rowLabelBg, colLabel, colLabelBg, value: number | null, count, unit: string | null, mixedUnits: boolean, currency }`.

Row zod schemas live in `src/lib/explore-rows.ts`; the CSV columns are those schemas' keys in order (research R7).

## Errors

| HTTP | code | When |
|---|---|---|
| 400 | `invalid_view` | strict parse or refinement failed; `details` holds the zod issues. Over the API and MCP, also a filter key that names no Chain, Store, Category, Product type or Source; the message names the keys and `GET /api/v1/catalog` |
| 400 | `invalid_link` | `{link}` is not an `/explore` URL of this app |
| 400 | `bad_cursor` | the cursor does not belong to this view |
| 422 | `view_too_large` | the 5 s statement timeout hit; narrow the view |

Errors use `@viktorbarzin/runtime`'s error envelope.

## Query keys

`exploreKeys.view(view)` is `["prices", "explore", normalisedView]`, under 001's `priceKeys.all` (`["prices"]`), so every Price write that 001 publishes also refreshes open Explore views. `indexKeys.all` is `["prices", "index"]`.
