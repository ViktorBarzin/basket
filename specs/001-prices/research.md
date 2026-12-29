# Research: Prices

Phase 0 for `specs/001-prices/spec.md`. Sources read: the spec, `GLOSSARY.md`, ADR-0001 and ADR-0002, the constitution, `AGENTS.md`, app-kit `docs/stack.md`, the three 2026-12-21 grocery-compare reports in `~/code/plans`, `docs/research/2026-12-21-uk-price-sources.md`, `docs/research/2026-12-21-live-probes.md`, and the infra stacks named below. Each section is Decision, Rationale, Alternatives.

## R1. Stack and process layout

**Decision**: One TanStack Start app on Bun (the template), plus one pg-boss worker process from the same image (`entrypoints/worker.js`), on the infra path through `modules/kubernetes/tanstack_app` at `basket.viktorbarzin.me`, `signup_mode = "request"`. Collection is scheduled with pg-boss schedules inside the worker, not with Kubernetes CronJobs. The worker pod carries a second container, the **fetch sidecar** (R3), reachable only on `127.0.0.1:8081`.

**Rationale**: The template and the stack guide fix the app shape. `stacks/real-estate-crawler/wrongmove-jobs.tf` is the closest precedent (pg-boss worker, scrape runs, a Garage bucket, Prometheus alerts on run outcome); Basket copies it. pg-boss schedules keep every source's timing in the app's database next to its `enabled` flag, so turning one source off is a row change, not an infra apply. Each `collect.<slug>` job reads the Source row again before its first request; a Source turned off or retired since the worker started sends nothing and loses its schedule. Turning it back on needs a worker restart, which schedules it again. The worker is always on anyway (receipt reading in 002), so a sidecar adds no new always-on pod and needs no Service or NetworkPolicy.

**Alternatives**: One CronJob per source, as Wrongmove does: visible in Terraform and suspendable per source, but each needs its own connection share and an infra apply to change. A separate fetch Deployment with a Service: same code, one more object and a NetworkPolicy for nothing.

## R2. Connection budget

**Decision**: Database `basket` in `stacks/dbaas` with `connection_limit = 10`. App pod 5 (pool 4 + 1 LISTEN), migrate init container 1, worker 3 (`JOB_POOL_MAX=3`, shared by pg-boss and Drizzle). Peak 9.

**Rationale**: Stack guide, "Database": 5 per app pod, migrations 1 more, and a worker multiplies the budget, so the infra owner sets it. Viktor is the infra owner and approved the worker.

**Alternatives**: Pool 1 for the worker: the gov-file load (R7) and a receipt read would queue behind each other.

## R3. UK Chrome fingerprint route: curl_cffi in a Python sidecar

**Decision**: Tesco, Sainsbury's, Waitrose, M&S and Lidl UK requests go through a small Python HTTP service in the worker pod (`fetcher/`, image `ghcr.io/viktorbarzin/basket-fetch`), built on **curl_cffi** with `impersonate="chrome"`. It is a transport only: it takes one request and returns status, headers and body (`contracts/fetch-sidecar.md`). Paging, parsing, the request budget, the stop on 401/403/429 and the Run record all stay in TypeScript. The sidecar also extracts text from Lidl leaflet PDFs with pypdfium2 (R6).

**Rationale**:
- Bun's `fetch` cannot change its TLS or HTTP/2 fingerprint, and the 2026-12-21 probes show the Akamai block follows the fingerprint: the Sofia ISP address got the same 403 as the UK proxy.
- Lidl UK's search answered a plain GET 401 and the same URL through curl_cffi 200 (R6), so one sidecar serves five Chains.
- curl_cffi is what the working projects cited in the UK sources report use against these exact chains on 2026-12-21: CompareGroceryPrices (Tesco browse pages), albertwine (Sainsbury's flight payload, Waitrose with `chrome131`, M&S with a store cookie). It ships current Chrome targets and the patched libcurl in one wheel.
- **curl-impersonate** directly would mean shipping its binary and shared libraries into the distroless Bun image and calling it as a subprocess per request with hand-copied header sets, or writing a `bun:ffi` binding to libcurl-impersonate. Both are custom code that curl_cffi already is.
- A transport-only sidecar keeps one implementation of the run rules (collect.one-attempt-per-run, collect.records-run) and lets every source be tested in TypeScript against saved responses. The Python part is about 100 lines with its own tests.
- The constitution's single-stack rule is kept for the app; the sidecar is listed in the plan's Complexity Tracking.

**Alternatives**:
- A Python CronJob per chain that also parses and writes to Postgres: duplicates the Run and budget logic in a second language and needs a database connection per job.
- The cluster's `chrome-service` over CDP for the Akamai chains too: a real browser passes Akamai's sensor script, but chrome-service is one shared browser used by tripit, wealth and chesscom-streak, and a few hundred page-context calls a day per chain would hold it for minutes. Kept as the route for Ocado and Sainsbury's (R4) and as the next step for any chain where curl_cffi gets 403.
- BasketScout's keyless API: rejected in ADR-0001 (a competitor's service, 600-request limit).

## R4. UK sources, one per Chain

All UK prices are national Online prices (spec Assumptions), stored per Chain with no Store. Collection is **type-driven**: each run searches the Chain for every active UK Product type (R9) and keeps the first page of results. That bounds requests to roughly the number of active types per Chain per day, and keeps every run inside the request budget.

| Chain | Endpoint | Transport | Price kinds | Notes |
|---|---|---|---|---|
| Asda | Algolia `ASDA_PRODUCTS`, app `8I6WSKCCNV`, public search key | direct | shelf, promo (`OFFER`, `WASPRICE`) | Zone `EN` for London. Key kept as a setting; asda.com itself answers 403, so the key is not re-read from the page. |
| Iceland | Algolia `r1_iceuk_production__products__default`, app `FAWURXX413`, `Referer: https://www.iceland.co.uk/` | direct | shelf, promo (`productPromotions`) | Uses headline `price.GBP`. `matrixPrices` is stored raw on the Product for a later zone check against a London Iceland Receipt. |
| Aldi | `asl.api.aldi.co.uk/commerce/v3/product-search`, `servicePoint=C091`, `limit=60` | direct | shelf | Price in pence. |
| Morrisons | `groceries.morrisons.com/api/webproductpagews/v6/product-pages/search` | direct | shelf, promo, card (More Card) | robots.txt disallows `/api/`; accepted under ADR-0001 for the private prototype. |
| Tesco | `xapi.tesco.com` GraphQL `search`, public `x-apikey` | sidecar | shelf, promo, card (Clubcard Price) | Fallback: browse pages with the Apollo cache, same transport. |
| Sainsbury's (`sainsburys-cdp`) | `chrome-service` over CDP: a fresh context loads the search page `/groceries/search?searchTerm=<term>` once per type; the products come from the page's Next.js flight payload (`self.__next_f.push`), as the groceries-api product records | browser | shelf, promo, card (Nectar Price) | The page is rendered on the server and calls no product API. A Nectar promotion makes the shown price the Card price and its `original_price` the Shelf price. `sainsburys-api` (the groceries-api search over the sidecar) is retired: Akamai answered 403 to it. |
| Waitrose | `api/content-prod/v2/cms/publish/productcontent/search/-1`, `Authorization: Bearer unauthenticated` | sidecar | shelf, promo | |
| M&S | `/food/_data/api/fetch-plp` with cookie `MS_FOOD_STORE=919` (Southbank Place) | sidecar | shelf, promo | Category-driven: each M&S food category is mapped to the Product types it holds. |
| Ocado | `chrome-service` over CDP: a fresh context loads ocado.com once to clear the AWS WAF challenge, then calls `webproductpagews/v6/product-pages/search` from the page | browser | shelf, promo | Same pattern as wealth's Fidelity connector (`stacks/wealth/jobs.tf`); needs chrome-service's NetworkPolicy to admit namespace `basket` on 9222. |
| Lidl UK (`lidl-gb`, primary) | `www.lidl.co.uk/q/api/search`, `assortment=GB`, `locale=en_GB`, Food & Drink category `10068374` | sidecar | shelf, promo, card (Lidl Plus), valid from/to | Category-driven, like M&S: one listing of Lidl's online food range a day. R6. |
| Lidl UK (`lidl-gb-leaflet`, fallback) | Schwarz leaflet API `endpoints.leaflets.schwarz/v4/overview?client_locale=lidl/en-GB` | direct + sidecar PDF text | shelf, promo, valid from/to | Source kind `leaflet`; its Prices count only where `lidl-gb` has none fresh. R6. |
| Co-op | none | none | none | Imperva challenge, per-store prices, no current working code anywhere (report, Co-op row). Source row exists with status `no_route`. |

Co-op is the 11th Chain without a route; outcome.uk-chains-covered (9 of 11) leaves room for one more failing source on a given day.

**What the build's probes found** (2026-12-21, one request per endpoint, docs/research/2026-12-21-live-probes.md):

- Asda, Iceland, Aldi, Morrisons, Tesco, Waitrose, M&S and Lidl UK answered 200 on the routes above.
- Sainsbury's answered Akamai's 403 to curl_cffi through the sidecar, from Sofia and through a London residential proxy; every `sainsburys-api` Run from 2026-12-22 to 2026-12-29 ended `blocked` (the first two after 2 and 4 answers of 200). On 2026-12-29 chrome-service loaded the search page from Sofia with 200, while a `fetch()` of the groceries-api from inside that page still got 403. So `sainsburys-cdp` reads the page, and `sainsburys-api` is retired (`retired_on` 2026-12-29).
- Ocado: the AWS WAF page answered 202, set `aws-waf-token`, then reloaded as 200. The new site has no `window.__INITIAL_STATE__`; the CSRF token is in the page HTML as `"csrf":{"token":...}`, and the adapter sends it as `x-csrf-token`.
- Co-op: Chrome over chrome-service passed Imperva, but the deals page lists only deal names and calls no product API. Prices sit behind a store choice on shop.coop.co.uk, which was not probed. Co-op keeps `transport = 'none'`.
- Bulgaria: eBag (`/categories/<id>/products/json`), Glovo (store page, then `api.glovoapp.com` per category) and lidl.bg (the campaign pages linked from the home page, items in `data-grid-data`; no search API) have direct routes. tmarketonline.bg answered a Cloudflare 403, so `tmarket-online` has `transport = 'none'`. lidl.bg's IANs, padded to 7 digits, are Lidl's codes in the gov file, so an offer attaches to the gov-file Product.

## R5. London egress (collect.london-fallback)

**Decision**: Each Source has an `egress` setting, `direct` (default) or `london`. With `london`, the sidecar sends that source's requests through `LONDON_PROXY_URL`, and Bun `fetch` uses the same proxy for direct sources. When the setting is `london` and `LONDON_PROXY_URL` is unset, the run ends at once with outcome `failed`, reason `egress_unavailable`, and no request is sent. The proxy itself is a later infra change on the London Flint 2 router over the existing WireGuard tunnel, which needs Viktor's go; nothing in this plan depends on it.

**Rationale**: Spec requires the ability, not its use. The existing `proxy-egress-uk` service exits through a VPN in a hosting ASN, which `homelab how` and ADR-0001 both say scores badly with anti-bot systems, so it is not the fallback.

**Alternatives**: `proxy-egress-uk` (rejected above); a gluetun sidecar per pod (documented in `stacks/proxy/README.md` but never run).

## R6. Lidl in both Countries (collect.lidl-both-countries)

Lidl is one Chain in each Country, with two Sources in each.

| Country | Source | Role | Source kind | Transport | Built in |
|---|---|---|---|---|---|
| UK | `lidl-gb` | primary: Lidl's own website product data | `online` | sidecar | London phase |
| UK | `lidl-gb-leaflet` | fallback: the weekly leaflet PDFs | `leaflet` | direct + sidecar PDF text | London phase |
| BG | `kzp-file` | every Lidl Store's prices (R7) | `in_store` | direct | Sofia phase |
| BG | `lidl-bg-offers` | lidl.bg's weekly offers | `leaflet` | direct; sidecar if refused | Sofia phase |

### What was measured

- 2026-12-21 21:24 UTC, plain GET of `https://www.lidl.co.uk/q/api/search?q=milk&locale=en_GB&assortment=GB&version=2.1.0`: **401**, empty body ([uk-price-sources](../../docs/research/2026-12-21-uk-price-sources.md)).
- 22:09 UTC, the same URL through curl_cffi 0.17.1 with `impersonate="chrome"`, `Accept: application/json, text/plain, */*` and `Referer: https://www.lidl.co.uk/`: **200**, `server: myracloud`, `content-type: application/mindshift.search+json;version=2`, 128,533 bytes ([live probes](../../docs/research/2026-12-21-live-probes.md)). Saved as `src/server/sources/lidl-gb/fixtures/search-milk.json`.
- That probe changed the fingerprint and the headers together, so it does not show which of the two the 401 followed. A project that reads lidl.bg every day with plain Java HTTP notes "Accept: application/json alone is rejected with HTTP 401" ([sofia-supermarkets-api LidlProductsExtractor.kt](https://github.com/StefanBratanov/sofia-supermarkets-api/blob/master/src/main/kotlin/com/stefanbratanov/sofiasupermarketsapi/extractors/LidlProductsExtractor.kt), last commit 2026-12-20).
- The answer: `numFound` 16, `maxfetchsize` 1000; 15 items in Food & Drink (facet value `10068374`) and 1 in Home. Each item's `gridbox.data` holds `productId`, `ians`, `fullTitle`, `brand.name`, `price.price`, `price.oldPrice`, `price.packaging.text`, `price.basePrice.text` (unit price), `regionsPrices["1"].currentPrice` with `startDate` and `endDate`, the Lidl Plus price in `lidlPlus[]` and `regionsPrices["1"].currentLidlPlusPrice`, `storeStartDate` and `storeEndDate` (Unix seconds), and `keyfacts.wonCategoryPrimary` (for example `Worlds of need/Food and near food/Cheese, dairy products & eggs/Milk & Cream`).
- Coverage: none of the 16 items is milk to drink; they are chocolate, cream, biscuits and coffee. All 16 carry the "New arrivals" flag. 14 have a dated in-store window, such as 2026-12-10 to 2026-12-24. 2 have only a Lidl Plus price. 4 give a pack size. So lidl.co.uk lists Lidl's dated and seasonal ranges and few of its everyday lines. The same gap was reported for lidl.nl in November 2026: Lidl "clearly no longer publishes the full store range online" (translated from Dutch), 538 food products ([supermarket-scraper PR #49](https://github.com/shelly-nas/supermarket-scraper/pull/49)). This is one query; the first scheduled listing run gives the real count for GB.

### Decision: `lidl-gb`, the primary UK source

- Daily pg-boss schedule (collect.uk-daily). Each run pages `GET https://www.lidl.co.uk/q/api/search?assortment=GB&locale=en_GB&version=v2.0.0&category.id=10068374&offset=<n>&fetchsize=1000` until `offset >= numFound`, at most 5 requests. This category id with `assortment=GB` is in [lidl-guesser useLidlApi.ts](https://github.com/YeDoly/lidl-guesser/blob/main/server/utils/useLidlApi.ts) (March 2026); sofia-supermarkets-api and supermarket-scraper use the same id on lidl.bg and lidl.nl.
- Transport `impersonate` through the sidecar, with the probe's headers. The first 401, 403 or 429 stops the run, as for every source (R12). `transport` is a Source column, so a later probe that shows plain HTTP works moves it to `direct` without code.
- Coverage `partial` (R8): a Product missing from the listing closes nothing; its Price ends at its own `valid_to`.
- Each item becomes one Product: code `productId`, name `fullTitle`, brand `brand.name`, size text `price.packaging.text`. `ians` and `wonCategoryPrimary` stay in `raw`. An item with no price at all is skipped and counted.
- Prices per item:
  - `price.price` is a Shelf price. When `price.oldPrice` or `discount.deletedPrice` is above it, `price.price` is a Promo price and the old price a Shelf price, as for Asda's `WASPRICE`.
  - The Lidl Plus price is a Card price for the Lidl Plus Loyalty card (price.card-needs-card).
  - `validFrom` and `validTo` come from `regionsPrices["1"].currentPrice` `startDate` and `endDate`, else from `storeStartDate` and `storeEndDate`, as Europe/London dates. An item whose window starts after the run date is stored with that `validFrom` and counts only from that day (spec edge case on promo dates).
- Source kind `online`, like every UK website source, so its Prices carry the "online" label (spec Assumptions: UK online prices are national). Freshness limit 2 days.
- The parser is built against `search-milk.json`, which has the listing's item shape. No second live request is sent during development.

### Decision: `lidl-gb-leaflet`, the UK fallback

- Daily pg-boss schedule (collect.uk-daily), one overview request a day. Read the leaflet overview, and for each new GB flyer download the PDF once, archive it in the bucket under `leaflets/lidl-gb/<flyer id>.pdf`, ask the sidecar for per-page text, and send the text to Claude (haiku, no tools) to list offers as `{name, price, was_price, unit_text, valid_from, valid_to}`. Each offer becomes a Lidl UK Product and a Price whose `valid_to` is the leaflet end date. A day with no new flyer counts the offers of flyers the overview still lists as valid, so the Run is `ok`, not `empty`. A page with no text layer is rendered to a JPEG by the sidecar and sent as an image instead.
- **Fallback rule**, in the comparison query (`prices/query.server.ts`): for one Chain and one Product type, a Price from a Source of kind `leaflet` is used only when no Source of another kind has a fresh Price for that type. In the UK this makes the leaflet count only where `lidl-gb` has nothing fresh, which covers a day `lidl-gb` is blocked. In Bulgaria the same rule puts `lidl-bg-offers` behind the gov file, which price.in-store-wins already asks for.
- The leaflet source runs every day even while `lidl-gb` is healthy. So a broken leaflet route raises its own alert before it is needed. The cost is one overview request a day and Claude calls for each new flyer, through claude-agent-service.
- Freshness limit: the leaflet end date (spec Assumptions).

### Decision: Lidl in Bulgaria

- `kzp-file` already holds Lidl: 149 Stores (43 in Sofia) and 798 Product codes in the 2026-12-20 file, and no Lidl code has two regular prices across Stores ([bg-feasibility](../../docs/research/2026-12-21-bg-feasibility.md) §3).
- `lidl-bg-offers` is built in the Sofia phase, after the gov file. Daily schedule at 09:00 Europe/Sofia. It reads lidl.bg's current weekly offers, the route sofia-supermarkets-api reads every day ([LidlSublinksScraper.kt](https://github.com/StefanBratanov/sofia-supermarkets-api/blob/master/src/main/kotlin/com/stefanbratanov/sofiasupermarketsapi/links/LidlSublinksScraper.kt)):
  1. `GET https://www.lidl.bg/` and take the current-week links `/c/<slug>/a<id>` from the hero block (`AHeroStage__Body-Current`), keeping the page's cookies.
  2. `GET` each campaign page and take its embedded `/q/api/search?assortment=BG&...` path.
  3. Page that search with `locale=bg_BG&version=v2.0.0&fetchsize=100`, with `Accept: application/json, text/plain, */*`, `X-Requested-With: XMLHttpRequest`, the campaign page as `Referer`, and the cookies.
  About 10 to 20 requests a day.
- Transport `direct` first, as sofia-supermarkets-api does. One probe at the start of the Sofia phase fixes it, as for eBag and Glovo (R13); a 401 there moves the source to `impersonate`.
- The items have the same shape as on lidl.co.uk, so `lidl-gb`'s parser reads them, with amounts in EUR. Prices apply to the whole Chain (`storeKey` null), since Lidl's prices in Bulgaria are national. Kinds and dates follow `lidl-gb`.
- Source kind `leaflet`: a fresh gov-file In-store price wins where both exist. The offers add what the gov file lacks: the offer dates, next week's offers, and Lidl Plus Card prices, which the gov file folds into its promo column.
- Joining to the gov file: GB items carry 7-digit `ians` such as `5200836`, and the gov file's Lidl codes are 7-digit, such as `7201323`. Whether they are the same number is not checked; the Sofia probe checks it. If they join, an offer attaches to the gov-file Product and keeps its seeded type. If not, each offer is a new Product for `types.assign`.

### Rationale

- collect.lidl-both-countries asks for Lidl's own website data first in the UK, and the measured route answers 200 with structured prices, Card prices and dates.
- A category listing beats type-driven search here: the probe's "milk" search returned chocolate and cream, so a search per Product type would spend requests on wrong matches. The whole online food range fits in 1 or 2 requests at `fetchsize` 1000.
- lidl.co.uk and lidl.bg run the same search service (`mindshift` content type, `gridbox.data` items), so one parser serves both Countries.
- The measured coverage gap means Lidl UK's everyday lines, such as milk and bread, come mainly from Receipts (002). outcome.uk-chains-covered still holds while `lidl-gb` runs daily; Lidl adds few rows to outcome.uk-staples-priced.

### Alternatives

- `/q/search?q=` HTML with `data-grid-data` attributes, read with plain urllib by [albertwine aldi_lidl.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/aldi_lidl.py): the same item data inside a page whose markup changes more often.
- The weekly campaign page `/c/store/pick-of-the-week/a<id>` for GB, as [mealplanner1108](https://github.com/qasdasd554/mealplanner1108/blob/main/backend/app/services/uk_leaflet_promotions.py) reads it: that week's picks only; the listing holds them too.
- Leaflets only for GB, the previous decision: offers only, and every price passes through Claude.
- Lidl Plus app API: needs a Shopper's login.
- lidl.bg `ExportFirstList.xlsx`: the same per-Store data the gov file already has.

## R7. Bulgarian government file

**Decision**:
- Daily schedule at 08:00 Europe/Sofia for the previous day's ZIP (`last-modified` is 22:01 the same day, so ten hours of slack). Each run first reads `/opendata` and fetches, in date order, every linked ZIP (the last 14 days) that `kzp_file` does not hold yet, so one missed day is caught up the next morning and the first run takes all 14. A missing previous-day ZIP ends the Run `failed` with `file_missing`, which alerts.
- Archive each ZIP unchanged in the bucket at `kzp/<YYYY-MM-DD>.zip` before parsing (collect.archive-government-file). About 21 MB a day, 7.6 GB a year.
- Unzip with `fflate` one CSV at a time, parse with `csv-parse`, map each file to a Chain by the ЕИК in its file name.
- Load **every Store** (about 9,500) and every Product, but write Prices only for Stores in **watched settlements**: Sofia (EKATTE 68134) by default, plus the settlement of any Store a Shopper puts in My stores. Adding a settlement backfills it from the archived ZIPs.
- Store identity is the full store-name string, as the КЗП rules define it; a rename is a new Store.
- `Цена в промоция` becomes a Promo price. The КЗП rules fold card discounts into this column, so these Promo prices carry `may_include_card = true` and the UI says "may need a card".
- Category 1 to 101 assigns the seeded Product type by rule (type.seeded-from-government-list, type.assigned-once).
- From 9 August 2027 the source's `retired_on` makes its status `stopped` and the alert rule ignores it.

**Rationale**: 180 MB of CSV a day is about 1.5 million rows. Storing each as a row every day would be about 550 million rows a year on the shared Postgres, whose WAL is already a watched cost (`stacks/dbaas` notes on wrongmove). Price history is stored as change intervals (R8), and the watched-settlement filter cuts the open rows by about 4x while the archive keeps every row for replay.

**Alternatives**: Every Store's Prices (4x the rows for no current Shopper); chains' own-site files (only some chains publish one, and the ZIP has all 61).

## R8. Price storage: change intervals

**Decision**: A Price row is one amount for one Product at one Store (or the whole Chain), of one kind, from one Source, over an interval `seen_from .. seen_to` (`seen_to` null while open). A run inserts a row only when the amount changes or a new Product appears, and closes the open row when the amount changes. For a **snapshot** source (the gov file, which lists every Product of every Store each day) a Product missing from the day's file closes its row, and an open row's last sighting is the source's last good run. For a **partial** source (type-driven UK and online searches) absence means nothing, so each sighting updates `last_seen_on` on the open row.

**Rationale**: price.history-kept asks for every collected Price, not only the latest; intervals keep every observation without a row per day. The partial-source update touches only the few thousand rows a UK run sees.

**Alternatives**: One row per sighting (volume above); latest only (breaks price.history-kept).

## R9. Product types and Claude assignment

**Decision**:
- Seed the 101 КЗП categories as Product types with Bulgarian and English names, a unit (`g`, `ml` or `piece`) and a size band taken from the category name ("Прясно мляко от 2% до 3,6% 1 л" becomes 900 to 1,100 ml). The seed is a committed JSON file written by hand from the КЗП list.
- Seed about 60 UK staple types ("semi-skimmed milk, 2 pints": 0.5 to 2.5 L, among them) with English search terms. Long-life (UHT, sterilised) and lactose-free milk are types of their own, 0.5 to 1.5 L and not staples, so fresh milk is never compared with them.
- Every new Product goes through one pg-boss job, `types.assign`, which batches up to 100 unassigned Products of one Chain into one call to claude-agent-service (R10, model `haiku`). The answer, per Product: an existing type id or a new type (names, unit, band), the brand, the size and the pack count. A gov-file Product sends its category's type as fixed and asks only for brand and size.
- A Shopper's move sets `type_source = 'shopper'`; the job never writes a Product whose type came from a Shopper (type.correction-sticks).
- **Active UK types**: types with a UK Purchase or Due list entry in the last 90 days, plus the UK staples. UK sources search only these.

**Rationale**: ADR-0002. Batching keeps the first gov-file backlog (about 58,000 Products) to about 580 calls, worked at concurrency 2 over a few hours, then a few calls a day.

**Alternatives**: Name rules only (ADR-0002 rejected fuzzy matching); Claude per Product (100x the calls).

**Update 2026-12-22**: The first live run measured about 2 minutes per call on the shared claude-agent-service. The 2026-12-20 government file holds 47,692 Products, so its backlog would hold the service for about 17 hours. A government-file Product that arrives with its fixed type and a size from the file is now marked assigned without a call. Claude would add only its brand, and the brand stays empty until a Receipt or a Shopper fills it.

## R10. Calling Claude without new spend

**Decision**: Use claude-agent-service's restricted pod, `http://claude-agent-restricted.claude-agent.svc.cluster.local:8080`, endpoint `POST /v1/chat/completions` (OpenAI-shaped, synchronous) with `no_tools: true`, Bearer token from Vault `secret/claude-agent-service` `api_bearer_token` copied into `secret/basket` as `claude_agent_token` (Wrongmove's pattern, `stacks/real-estate-crawler/wrongmove.tf`). Images go as `image_url` data URIs (JPEG). Each answer is parsed with zod; a malformed answer fails that batch and the job retries once.

**Rationale**: The service caps each call at $2 and 900 s, takes images inline, and needs no agent file in infra for chat completions. book-search's photo reader uses the same call shape (`book-search/backend/photo.py`). The async `/execute` path takes no images and passes the prompt on a command line.

**Alternatives**: Anthropic API directly (new spend); a local vision model (worse line accuracy in the receipts report).

## R11. Freshness, status and alerts

**Decision**:
- Source status is derived, not stored: `ok`, `stale` (no good run within `freshness_days`), `blocked` (last run stopped by 401/403/429), `failing` (last run failed or got no Prices), `stopped` (`retired_on` passed or disabled), `no_route`.
- The web pod exports gauges read from Postgres at scrape time, so they hold across restarts (Wrongmove's `run-gauges.server.ts` pattern): `basket_source_last_good_run_timestamp_seconds{source}`, `basket_source_last_run_outcome{source,outcome}`, `basket_source_freshness_seconds{source}`, `basket_source_active{source}`.
- infra changes: add `basket_.+` to the keep allowlist in `stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl`, and a rule group `Basket` with `BasketSourceStopped` (last run of an active source ended `blocked`, `failing` or `empty`) and `BasketSourceStale` (last good run older than its freshness limit), both `severity: warning`. Viktor switches the group on at notify.viktorbarzin.me once; the alert-fixer also sees warnings, so each rule's description says how to tell a real block from a misfire and not to retry from the devvm.
- Comparisons read Prices through one query that applies the freshness rule (outcome.no-stale-as-current); stale Prices are shown only with a "stale" label and never ranked.

**Rationale**: Alertmanager sends every alert to the notify pipe; a new rule reaches nobody until someone switches it on (`docs/agents/monitoring.md`). A daily source that stops raises `BasketSourceStopped` within minutes of its run, which meets fresh.alert-on-stop and outcome.stop-alert-same-day.

**Alternatives**: Email from the app (no SMTP path from apps on Cloud; the notify pipe is the homelab route).

## R12. Request budget and pacing

**Decision**: Every source runs through one TypeScript `SourceHttp` client per run that sends one request at a time with a per-source delay (1 s default, 3 s for tmarketonline.bg per its Crawl-Delay), never retries a request, counts requests by status, and on the first 401, 403 or 429 marks the run `blocked` and refuses every later request of that run. Each source also has `max_requests` per run (default 400). Tests use a fixture transport over saved responses; no test touches a live site.

**Rationale**: collect.one-attempt-per-run, and Viktor's rule on outside APIs. Wrongmove's `ingest/http` (transport, fixture transport, pacer, circuit breaker) is the precedent.

## R13. Bulgarian online shops

**Decision**: Built in the Sofia phase, after the gov file. T Market: tmarketonline.bg search pages per active BG type, then product pages for unknown Products only, reading JSON-LD `sku`, `barcode` and price, at 3 s per request. eBag and Glovo (Kaufland, Billa, Fantastico): the JSON calls their web apps make; each route is fixed by one probe request at the start of the Sofia phase, and a source with no working route stays `no_route` while the gov file covers the 101 categories. Glovo names carry Kaufland's 8-digit codes, which join to the gov file's codes. Lidl's weekly offers on lidl.bg are `lidl-bg-offers` (R6).

**Rationale**: The feasibility reports confirmed T Market's JSON-LD by measurement but did not probe eBag's or Glovo's APIs. Probing now would spend requests on a phase that starts after London.

## R14. Receipt photos and archives storage

**Decision**: One Garage bucket `basket` through infra's `stacks/garage` `local.app_buckets` (`namespace = "basket"`, `quota_gib = 20`), read by an ExternalSecret from Vault `secret/garage-apps/basket`. The template's `bucket.server.ts` uses it unchanged. Keys: `kzp/`, `leaflets/`, `receipts/<sub>/` (002).

**Rationale**: The constitution keeps state in Postgres or a Bucket, never on disk, and the same code then runs on Cloud. The garage app-bucket path exists for apps outside Cloud and is backed up nightly. 20 GiB holds the gov archive to its sunset (about 5.5 GB from now to August 2027) plus receipts. An NFS volume (as `stacks/reels`) would be disk state the constitution rules out.

## R15. Testing

**Decision**: `bun test` for pure functions (unit price, size band, interval diff, status, each source's parser against saved responses), DB tests with `TEST_DATABASE_URL` for the run writer and the comparison query, Playwright for the type page and the move-type flow. Every acceptance scenario has a test whose name starts with its requirement ID, such as `price.in-store-wins: picks the gov-file price over eBag`. The sidecar has pytest tests against a local HTTP server. Saved responses live in `src/server/sources/<source>/fixtures/`, captured once per source with one live request.
