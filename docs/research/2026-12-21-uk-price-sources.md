# UK grocery price sources reachable without parsing rendered HTML

Researched 2026-12-21 from Sofia egress (A1 Bulgaria, an ISP ASN). Follows [2026-12-21-grocery-compare-uk-feasibility.md](2026-12-21-grocery-compare-uk-feasibility.md) and does not repeat it. Every fact carries a URL. GitHub evidence comes from the GitHub API on 2026-12-21: commit dates, workflow runs and committed data files.

## Live probes I sent

One plain GET per domain, Chrome user agent, no cookies, no impersonation, 21:24 UTC. I stopped at the first refusal on each domain.

| Chain | URL probed | Result |
|---|---|---|
| Tesco | `www.tesco.com/groceries/en-GB/products/254516076` | **403**, Akamai "Access Denied" page with a `Reference #18...` id |
| Sainsbury's | `www.sainsburys.co.uk/groceries-api/gol-services/product/v1/product?filter[keyword]=...` | **403**, same Akamai page |
| Asda | `8i6wskccnv-dsn.algolia.net/1/indexes/ASDA_PRODUCTS?query=semi skimmed milk` (Asda's public search key) | **200** JSON, 49 hits, `PRICES.EN.PRICE` 1.75 for 4 pints |
| Aldi | `asl.api.aldi.co.uk/commerce/v3/product-search?currency=GBP&serviceType=walk-in&q=...&servicePoint=C091` | **200** JSON, 90 hits, `price.amountRelevantDisplay` "£0.95" |
| Lidl | `www.lidl.co.uk/q/api/search?q=milk&locale=en_GB&assortment=GB&version=2.1.0` | **401**, empty body |
| Lidl leaflets | `endpoints.leaflets.schwarz/v4/overview?client_locale=lidl/en-GB&region_id=0` | **200** JSON, 9 GB flyers with direct PDF URLs, valid 17-23 Dec and 24-30 Dec |
| Iceland | `fawurxx413-dsn.algolia.net/1/indexes/r1_iceuk_production__products__default?query=milk` | **200** JSON, 1,271 hits, `price.GBP` 1.75 for 2 L |
| Morrisons | `groceries.morrisons.com/api/webproductpagews/v6/product-pages/search?q=...` | **200** JSON, `price.amount` "1.75" and promotions |
| Ocado | `www.ocado.com/search?q=...` | **202**, empty body: the AWS WAF challenge |
| Waitrose | `www.waitrose.com/ecom/shop/browse/groceries/dairy_eggs_and_milk` | **no HTTP status** (curl 000): the connection closed before any response |
| M&S | `www.marksandspencer.com/food/l/drinks/alcoholic-drinks` | **200**, `__NEXT_DATA__` present, but no £ price without a store cookie |
| Co-op | `www.coop.co.uk/products/deals/chilled-and-deli` | **200** with an Imperva "Pardon Our Interruption" challenge page (`reese84` script) |
| Trolley | `www.trolley.co.uk/product/pizza-express-classic-margherita/TWK959` | **200**, JSON-LD `Product` with only the lowest price (£2.75); per-store prices in HTML only |
| BasketScout | `api.basketscout.co.uk/mcp`, `initialize` then one `search-products` | **200**, no key; header `x-ratelimit-limit: 600`; results `checked` at 12:39 to 20:18 UTC today |

The Sofia ISP address got the same Akamai 403 as the UK hosting proxy. So for Tesco and Sainsbury's, the block follows the client fingerprint, not only the IP. The projects below that still reach them use Chrome TLS impersonation (`curl_cffi`) or a real Chrome.

## Per chain

### Tesco

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **xapi GraphQL**, `POST https://xapi.tesco.com/` with a batched array of operations (`search`, product, taxonomy). Fields include `price { actual unitPrice unitOfMeasure }` and `promotions`. Search can be scoped to a `storeId`. [open-supermarkets tesco/api.ts](https://github.com/abracadabra50/open-supermarkets/blob/main/src/providers/tesco/api.ts) | Static public `x-apikey` from the site's bundles, plus headers `language: en-GB` and `region: UK`. Reads work anonymously: "Verified against anonymous xapi responses on 2026-11-04. No account needed." (same file) | Akamai on sign-in; "Everything but sign-in and payment is plain `fetch`" [basketeer README](https://github.com/tobyandrews1985/basketeer) | basketeer pushed 2026-12-19; open-supermarkets Tesco commits 2026-11-04 |
| Server-rendered browse pages `tesco.com/shop/en-GB/browse/{category}/all?page=n`, 24 per page. The page embeds an Apollo cache in `script[type="application/discover+json"]` [albertwine tesco.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/tesco.py) | None | Akamai. Works with `curl_cffi` `impersonate="chrome"` [CompareGroceryPrices tesco.py](https://github.com/AHussain07/CompareGroceryPrices/blob/main/scrapers/tesco.py); albertwine uses real Chrome over raw CDP because Akamai rejects Playwright's automation flag [tesco_cdp.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/tesco_cdp.py) | `app/public/tesco.csv` rewritten 2026-12-21 12:58 UTC (+13,543/-13,944 lines) by a GitHub-hosted `ubuntu-latest` runner, Mon and Thu cron [workflow](https://github.com/AHussain07/CompareGroceryPrices/blob/main/.github/workflows/scrapers.yml). albertwine logged 600 Tesco beer listings on 2026-12-21 [data](https://github.com/joshp123/albertwine/blob/main/data/listings/2026/2026-12-21.jsonl) |

The Tesco Labs developer portal is gone (prior report). No price file, open data or public feed found.

### Sainsbury's

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **groceries-api**: `GET https://www.sainsburys.co.uk/groceries-api/gol-services/product/v1/product?filter[keyword]=milk` returns `products[]` with prices [open-supermarkets skill](https://github.com/abracadabra50/open-supermarkets/blob/main/skills/sainsburys.md) | None for search in uk-food's scraper [run_scrape_uk.mjs](https://github.com/akanepajs/uk-food/blob/main/scraper/run_scrape_uk.mjs). grocery-cli says Akamai rejects requests without a logged-in session, but it marks that client "untested live" [sainsburys.go](https://github.com/jgalea/grocery-cli/blob/main/internal/sainsburys/sainsburys.go) | Akamai: my plain GET got 403 | uk-food committed daily Sainsbury's rows to 2026-12-17, from a "local scheduled task", and its freshness check has failed since 18 Dec [repo](https://github.com/akanepajs/uk-food) |
| Next.js flight payload on category pages, fetched with `curl_cffi` [albertwine sainsburys_cffi.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/sainsburys_cffi.py) | None | Akamai, passed with TLS impersonation | 464 Sainsbury's listings on 2026-12-21 [albertwine data](https://github.com/joshp123/albertwine/blob/main/data/listings/2026/2026-12-21.jsonl) |

### Asda

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **Algolia index** `ASDA_PRODUCTS` on app `8I6WSKCCNV`, search-only key `03e4272048dd17f771da37b57ff8a75e` read from the site's `#mobify-data.__CONFIG__.app.algolia` [albertwine asda.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/asda.py). Full catalogue by facet splitting on `PRIMARY_TAXONOMY.*`, since Algolia caps paging [CompareGroceryPrices asda.py](https://github.com/AHussain07/CompareGroceryPrices/blob/main/scrapers/asda.py) | Public key in headers; send `Origin`/`Referer: https://www.asda.com/` | None on algolia.net; my GET returned 200 | My probe today: `PRICES` has zones `EN`, `NI`, `SC`, `WA` (London = `EN`), plus `OFFER`, `WASPRICE`, `PRICEPERUOM`, `STOCK`, `NUTRITIONAL_INFO`. albertwine logged 482 listings today |

The key can rotate; albertwine reads it from the page config and keeps the constants as a fallback (same file).

### Morrisons

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **webproductpagews v6** on the Ocado platform: `GET /api/webproductpagews/v6/product-pages/search?q=...&tag=web&maxPageSize=..&maxProductsToDecorate=..`, `GET /product-pages?retailerCategoryId=..&nextPageToken=..` for categories, `PUT /products` with an ID array to fill in undecorated items [grocery-cli morrisons.go](https://github.com/jgalea/grocery-cli/blob/main/internal/morrisons/morrisons.go), [CompareGroceryPrices morrisons.py](https://github.com/AHussain07/CompareGroceryPrices/blob/main/scrapers/morrisons.py) | None; "Morrisons resolves the store/region server-side" (morrisons.go) | None seen: my plain GET returned 200 JSON. robots.txt disallows `/api/`; product pages `/products/...` are allowed [uk-food-prices README](https://github.com/andyhewitt35-cmyk/uk-food-prices) | `morrisons.csv` rewritten 2026-12-21 by the GitHub runner. My probe: `price.amount`, `unitPrice`, `promotions[].description` |

### Aldi

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **Commerce API** `GET https://asl.api.aldi.co.uk/commerce/v3/product-search?currency=GBP&serviceType=walk-in&categoryKey=..|q=..&limit=30&offset=..&servicePoint=C091`; `limit` must be one of 12, 16, 24, 30, 32, 48, 60 [API spec](https://github.com/hieudoanm/companion.aldi.co.uk/blob/master/docs/06-api-specification.md) | None | None seen: 200 from Sofia today | Catalogue of "4,000+ products" committed 2026-12-19 [companion.aldi.co.uk](https://github.com/hieudoanm/companion.aldi.co.uk). Price in pence (`amount`), plus `comparisonDisplay` unit price |

Specialbuys: search results point only to the aldi.co.uk/specialbuys web viewer and third-party mirrors such as [offermate](https://www.offermate.co.uk/aldi/); I found no official PDF or JSON leaflet endpoint and did not probe one.

### Lidl

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **Leaflet API** (Schwarz Group): `GET https://endpoints.leaflets.schwarz/v4/overview?client_locale=lidl/en-GB&region_id=0` returns flyers with `pdfUrl`, `offerStartDate`, `offerEndDate`. The locale must be `lidl/xx-XX` [Lidl-flyer-tracker notes (Spain)](https://github.com/Jocrod1/Lidl-flyer-tracker/blob/main/docs/acquisition.md) | None | None: 200 today | My probe: GB flyers for 17-23 Dec and 24-30 Dec 2026. Prices are inside PDFs, so this route needs PDF extraction |
| Catalogue search `lidl.co.uk/q/api/search?...&assortment=GB&version=2.1.0` [lidl-guesser](https://github.com/YeDoly/lidl-guesser/blob/main/server/utils/useLidlApi.ts) | Unknown | My GET got **401** | Not usable from here. albertwine instead parses `data-grid-data` JSON from `/q/search?q=` HTML and found only 4 beers today, so the UK site prices few products [aldi_lidl.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/aldi_lidl.py) |
| Lidl Plus app API (offers, coupons, receipts) [ha-lidl](https://github.com/FaserF/ha-lidl), [lidlplus-api](https://github.com/zsobix/lidlplus-api) | Lidl Plus account login | n/a | ha-lidl pushed 2026-12-21. Out of scope here: needs a login |

### Waitrose

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **Content API**: `POST https://www.waitrose.com/api/content-prod/v2/cms/publish/productcontent/browse/-1?clientType=WEB_APP` (and `/search/-1`), page size 100; prices in `displayPrice`, `promotions[].wasDisplayPrice` [albertwine waitrose.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/waitrose.py) | Header `Authorization: Bearer unauthenticated`, `breadcrumb: wtr-website-browse` | Needs `curl_cffi` `impersonate="chrome131"` (same file). My plain curl got no HTTP response at all. GraphQL at `/api/graphql-prod/graph/live` for sessions and trolley [jonastemplestein/waitrose](https://github.com/jonastemplestein/waitrose/blob/main/waitrose.ts) | 385 Waitrose listings on 2026-12-21 (albertwine data) |

### Ocado (also the only online channel for M&S groceries)

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| Same Ocado-platform API as Morrisons: `/api/webproductpagews/v6/product-pages` and `PUT /v6/products` [albertwine ocado_cdp.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/ocado_cdp.py) | None, but needs the AWS WAF token cookie | AWS WAF: "cold HTTP requests get an empty 202 challenge" [open-supermarkets ocado skill](https://github.com/abracadabra50/open-supermarkets/blob/main/skills/ocado.md); my GET got exactly that. albertwine opens one Chrome tab to clear it "in ~2s", then calls the JSON API | 800 Ocado listings today (albertwine data). A plain-requests HTML scraper broke: 47 of 50 products marked removed, last price change 2026-05-08, although its daily job still succeeds [codeinthehole/food-scraper](https://github.com/codeinthehole/food-scraper) |

### Iceland

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| **Algolia index** `r1_iceuk_production__products__default` on app `FAWURXX413`, search-only key `dd51afec328646fc6b538411032deeb0`; "rejects requests without a matching storefront Referer" [grocery-cli iceland.go](https://github.com/jgalea/grocery-cli/blob/main/internal/iceland/iceland.go) | Public key plus `Referer: https://www.iceland.co.uk/` | None: 200 today | My probe: `price.GBP`, `priceInfo` unit price, `productPromotions`, and `matrixPrices` with 7 keys (`0`-`6`), probably price zones; I did not find which zone is London |

### Co-op

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| `api.shop.coop.co.uk/cms/category-page/<id>?store_id=<uuid>` [inverDeliver coop-scraper](https://github.com/m2a9x45/inverDeliver/blob/master/tools/coop-scraper/index.js) | Store id | Imperva on coop.co.uk (my probe). A 2026 availability checker drives Chrome over CDP and stops on 403 at `shop.coop.co.uk/api/store/set` [grocery-delivery-availability test](https://github.com/sipothemaster/grocery-delivery-availability/blob/main/tests/test_coop_probe.py) | Last code evidence from 2022-12-29; nothing current. Co-op prices are per store, and Express and Local prices are excluded even by BasketScout [basketscout.co.uk](https://basketscout.co.uk/) |

### M&S

| Source | Auth | Bot protection | Freshness evidence |
|---|---|---|---|
| `GET /food/_data/api/fetch-plp` and `__NEXT_DATA__.props.pageProps.viewModel` on `/food/l/...` pages, with cookie `MS_FOOD_STORE` set to a Foodhall (albertwine uses Southbank Place, SE1 7ND, store 919) [albertwine ms.py](https://github.com/joshp123/albertwine/blob/main/src/albertwine/stores/gb/ms.py) | Store cookie, no account | `curl_cffi` in albertwine; my plain GET got 200 but no prices without the cookie | 91 M&S listings today (albertwine data) |

## Published files, feeds and JSON-LD

- **No chain publishes a price file, open data set or public shopping feed.** I found none for any of the 11 chains; the prior report found no API scheme either. Google Merchant feeds are not public.
- **JSON-LD:** Trolley product pages carry a schema.org `Product` with one `Offer`, the lowest price only (my probe). On M&S PLP pages the only JSON-LD is a `BreadcrumbList` (my probe). Tesco and Sainsbury's product pages were 403, so I could not check theirs.

## Datasets

| Dataset | Chains | Granularity | Freshness | Licence | Use for a London feed |
|---|---|---|---|---|---|
| ONS price quotes [dataset page](https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/consumerpriceindicescpiandretailpricesindexrpiitemindicesandpricequotes) | None named: regions at about NUTS 1 so "no individual retailer... will be able to be identified" [glossary](https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/consumerpriceindicescpiandretailpricesindexrpiitemindicesandpricequotes/glossary) | Monthly; quotes lag indices by a month (Oct 2026 quotes released 16 Dec 2026) | OGL | None. From March 2026 quotes exclude COICOP Divisions 1 and 2, food and alcohol, because scanner data is merged in |
| Open Prices (Open Food Facts) [API](https://prices.openfoodfacts.org/api/v1/prices) | Any, crowdsourced | Per receipt or shelf photo | 2,139 GB prices of 360,170 in total; 25 GBP prices dated since 2026-11-21 (my API count today) | ODbL [about](https://prices.openfoodfacts.org/about); daily JSONL dumps [data guide](https://openfoodfacts.github.io/open-prices/guides/data/) | None: too sparse |
| Yappman daily basket on Apify, dataset `ynAT9NPps2EdjMOJa` [actor page](https://apify.com/yappman/uk-supermarket-price-scraper) | Tesco, Sainsbury's, Asda, Aldi | 212 rows, 20 staples, with EAN, unit price, loyalty price | `modifiedAt` 2026-12-21 05:31 UTC, 18,583 rows since 2026-09-24 (my API read) | CC BY 4.0 for the compilation | Good seed and a test oracle; too small for a full basket |
| Yappman monthly copy on Kaggle [dataset](https://www.kaggle.com/datasets/russellyapp/uk-supermarket-prices-daily-212-item-basket) | Same | Same | Last updated 2026-10-26 (Kaggle API) | CC BY 4.0 | Superseded by the Apify copy |
| "Time Series UK Supermarket Data" [Kaggle](https://www.kaggle.com/datasets/declanmcalinden/time-series-uk-supermarket-data) | Aldi, Asda, Morrisons, Sainsbury's, Tesco | Full rows, 827 MB | Last updated 2024-04-13 (Kaggle API) | Apache 2.0 | Stale; history only |
| CompareGroceryPrices CSVs [app/public](https://github.com/AHussain07/CompareGroceryPrices/tree/main/app/public) | Tesco, Morrisons (fresh); Asda (2026-11-02); Aldi and Sainsbury's (2026-07-06) | Category, name, price only | Tesco and Morrisons rewritten 2026-12-21 | No licence file seen | Usable as a twice-weekly cross-check |
| CMA, DBT | No grocery price dataset found in a search on 2026-12-21; the nearest open series is Yappman's weekly CC BY index [shelf-price index](https://data.yappman.com/shelf-price-index/) | Index only | Weekly, W51 published 2026-12-21 | CC BY 4.0 | None for item prices |
| Which? cheapest supermarket [article](https://www.which.co.uk/reviews/supermarkets/article/supermarket-price-comparison-aPpYp9j1MFin) | 8 chains | Basket totals only | Monthly | No download | None |

## Aggregators

| Aggregator | Access | Coverage | Freshness | Cost and terms |
|---|---|---|---|---|
| **BasketScout MCP**, `https://api.basketscout.co.uk/mcp`, Streamable HTTP, tools `search-products`, `get-product`, `lookup-barcode`, `price-shopping-list` (25 items), `browse-deals`, `list-stores` [Glama listing](https://glama.ai/mcp/connectors/uk.co.basketscout/grocery-prices) | No key (my probe); `x-ratelimit-limit: 600`, window not stated | Tesco, Sainsbury's, Asda, Morrisons, Ocado, Waitrose, Iceland, Aldi, M&S, B&M; matched by GTIN; loyalty prices [llms.txt](https://basketscout.co.uk/llms.txt) | "We re-check every price at least once a day" [home](https://basketscout.co.uk/); results checked today | Free. API terms page is JS-rendered and I could not read it ([/api-terms](https://basketscout.co.uk/api-terms)) |
| **Grocery Stats** REST API [docs](https://grocerystats.com/docs) | API key | 214,258 listings: Tesco 59,299, Ocado 50,917, Sainsbury's 30,806, Morrisons 27,986, Asda 25,551, Waitrose 15,670, Aldi 4,029; Clubcard where supplied [coverage](https://grocerystats.com/coverage) | Nightly; 98.9% of listings confirmed in the past 24 h at 21 Dec 20:37 UTC (same page) | 100 free credits a month, 1 credit per pack compared or per 10-result search page; free credits are for development only, public display needs a paid plan from £19/month [pricing](https://grocerystats.com/). Free CC BY sample of 50 packs [dataset](https://grocerystats.com/uk-supermarket-price-dataset) |
| UK Supermarket Prices API on RapidAPI [examples repo](https://github.com/projectworks007/uk-supermarket-prices-api) | RapidAPI key | Tesco, Sainsbury's, Asda, Morrisons, Aldi, Lidl, Argos | Says "live" | 50 calls a month free (repo README); the RapidAPI page did not render for me |
| Trolley | No official API found; third-party Apify actors only, e.g. [crawloop](https://apify.com/crawloop/trolley-grocery-price-scraper) | 14+ stores (prior report) | "Prices updated daily" (JSON-LD description, my probe) | robots.txt allows product pages but disallows `/search/` (brief); uk-food uses product pages only [README](https://github.com/akanepajs/uk-food) |

## Ranking for a daily London price feed

1. **Open JSON endpoints, plain HTTP, today:** Asda (Algolia, zone `EN`), Iceland (Algolia), Aldi (`asl.api.aldi.co.uk`), Morrisons (`webproductpagews`). All four returned 200 from Sofia with no cookie, and the cited projects page each through the full catalogue. Caveats: the Algolia keys can rotate, Morrisons' robots.txt disallows `/api/`, and Iceland's London zone is unknown.
2. **BasketScout MCP as the fill-in:** Tesco, Sainsbury's, Waitrose, Ocado and M&S with loyalty prices and GTIN matching, no key, prices checked today. Caveats: 600-request limit with an unknown window, national prices, terms unread, and the whole route depends on a competitor.
3. **TLS impersonation for the Akamai chains:** `curl_cffi` Chrome against Tesco browse pages or anonymous xapi, Sainsbury's groceries-api, and Waitrose with `Bearer unauthenticated`. Ocado and M&S need one Chrome tab for the WAF token or a store cookie. A GitHub-hosted runner rewrote Tesco's full CSV today, and albertwine pulled all 8 UK chains today. Not verified from our egress: plain curl got 403.

Lidl has no product-price route besides the weekly leaflet PDFs. Co-op has none: Imperva, per-store prices, and no current code.
