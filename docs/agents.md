# Basket for agents

This guide is served at `/api/v1/guide.md` and shown on `/agents`. It lists every HTTP route, MCP tool and SQL view, with one example each.

## 1. What Basket is

Basket collects grocery prices in the UK (GBP) and Bulgaria (EUR) and compares Chains, such as Tesco or Kaufland. Prices belong to one Country. Basket never sums, averages or ranks prices across Countries.

Words used here: a **Chain** runs many **Stores**. A **Product** is one Chain's item. A **Product type** is a kind of item at a set size, such as `semi-skimmed-milk-2-pints`. A **Category** groups Product types, such as `dairy-eggs`. A **Price** is what a Product costs, as a `shelf`, `promo` or `card` price. A **Price index** is the total a Chain charges for the same set of Product types in a Category.

## 2. Get a token

Agents use an Authentik service account in the **Basket Agents** group. Ask Viktor for one. Get a token with the `client_credentials` grant. Tokens last 15 minutes, so get a new one for each session.

```sh
TOKEN=$(curl -s https://authentik.viktorbarzin.me/application/o/token/ \
  -d grant_type=client_credentials -d client_id=$BASKET_CLIENT_ID \
  -d username=$AGENT_USER --data-urlencode password=$AGENT_APP_PASSWORD \
  -d scope='openid profile' | jq -r .access_token)
```

Send it on every call as `Authorization: Bearer $TOKEN`. Without a valid token, Basket answers 401 `unauthorized`.

## 3. Link to a Shopper

A token on its own sees shared data: Prices, Products, Chains and Categories. To read one Shopper's own data, such as their Loyalty cards, Due list or Split, link the agent to that Shopper once:

1. The Shopper signs in, opens `/agents` and selects "Link an agent". Basket shows an 8-character code. It works once, for 10 minutes.
2. The agent sends the code with its token:

```sh
curl -s https://basket.viktorbarzin.me/api/v1/agent-link -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"code":"7KQ4MZ2D"}'
```

`GET /api/v1/me` then says `"linked": true`. The Shopper can remove the link on `/agents`. A per-Shopper route called with an unlinked token answers 409 `agent_not_linked` with the steps above.

## 4. Learn the keys

`GET /api/v1/catalog` (MCP `get_catalog`) lists every key a filter takes: Chain keys such as `gb-tesco`, Category slugs, Source slugs, kinds, fields and sort keys.

```sh
curl -s "https://basket.viktorbarzin.me/api/v1/catalog?country=GB" -H "authorization: Bearer $TOKEN"
```

## 5. The View

Every question is a **View**: filters, a grouping, a pivot and a sort. The browser's `/explore` link and the API body are the same View, so an agent gets the same rows as the page. `/api/v1/openapi.json` has the full schema.

| Key | Meaning |
|---|---|
| `show` | `index` (Price index per Category and Chain), `prices` (one row per Price), `groups` (count, min, median, max unit price per group), `pivot` (two fields as rows and columns) |
| `countries` | `GB`, `BG` or both. `index` needs exactly one. With both, `country` becomes the first group and sort key. |
| `chains`, `stores`, `categories`, `types`, `brands`, `sources` | Keys from the catalog. A key that names nothing answers 400 `invalid_view`, never an empty answer. |
| `kinds` | `shelf`, `promo`, `card`. |
| `sourceKinds` | `in_store`, `online`, `leaflet`, `receipt`. |
| `q` | Text in a Product, brand or Product type name, in Bulgarian or English. |
| `when` | `"current"` (today's Prices) or `{"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}` (Price intervals that overlap those days). |
| `stale` | `include`, `exclude` or `only`. Each row says whether it is stale. The index never uses stale Prices. |
| `suspect` | `exclude` (default), `include` or `only`. A Price is suspect when its unit price is more than 10 times above or below the median unit price of its Product type in its Country (a type needs at least 3 open Prices for a median). Most often the pack size was misread. Each Price row says whether it is suspect. `{"show":"prices","suspect":"only"}` lists them for correction. The index does not use this key. |
| `day`, `cards`, `minCoverage` | Index only: the day, whether to use the Shopper's Card prices, and the coverage a Chain needs to be ranked (default 0.5). A Category ranks only when at least 2 Chains share 3 or more Product types. A Chain alone over the bar gets its total with `rank: null` and no `cheapest`, but only when it prices 3 or more of the Category's Product types; with fewer, no Chain in that Category gets a total. The index leaves out a Chain whose Prices are all stale. |
| `groupBy`, `pivot` | For `groups` and `pivot`. The unit (kg, L or piece) is always the last group key. |
| `sort`, `pageSize`, `cursor` | Up to 4 sort keys, 1 to 500 rows a page, and the `nextCursor` of the last page. |

Unit prices are in minor units (pence, euro cents) per kg, per L or per piece. Money is in minor units.

Photos: a row that names a Product has `imageUrl`, the https address of the Product's photo as its Source gave it. A row that names a Product type has `imageUrl` too: the photo of the type's cheapest fresh Product in the Country, or of any of its Products when none is fresh. Groups and pivot rows have one when grouped by `product` or `type`. `imageUrl` is `null` when there is no photo. The address is on the Chain's own site; Basket does not copy the photo. The Split answer gives each bought Product's photo in `productPhotos`, by Product id; a Product with no photo is left out.

Example: UK dairy promo prices in the last 7 days, by Chain, cheapest first.

```json
{"show":"groups","countries":["GB"],"categories":["dairy-eggs"],"kinds":["promo"],
 "when":{"from":"2026-12-15","to":"2026-12-21"},"groupBy":["chain"],"sort":[{"by":"min","dir":"asc"}]}
```

The same View as a browser link:

```text
/explore?show=groups&countries=%5B%22GB%22%5D&categories=%5B%22dairy-eggs%22%5D&kinds=%5B%22promo%22%5D&when=%7B%22from%22%3A%222026-12-15%22%2C%22to%22%3A%222026-12-21%22%7D&groupBy=%5B%22chain%22%5D&sort=%5B%7B%22by%22%3A%22min%22%2C%22dir%22%3A%22asc%22%7D%5D
```

## 6. HTTP routes

All routes are read only, except `agent-link`. Each needs a token, except `openapi.json` and `guide.md`.

- `GET /api/v1/openapi.json`: the OpenAPI 3.1 description of every route. `curl -s https://basket.viktorbarzin.me/api/v1/openapi.json`
- `GET /api/v1/guide.md`: this guide.
- `GET /api/v1/me`: who the token is and whether it is linked. `curl -s .../api/v1/me -H "authorization: Bearer $TOKEN"`
- `POST /api/v1/agent-link`: link to a Shopper with a code (section 3).
- `GET /api/v1/catalog`: the keys (section 4).
- `GET /api/v1/search`: Products and Product types by name. `curl -s ".../api/v1/search?q=butter&country=GB" -H "authorization: Bearer $TOKEN"`
- `POST /api/v1/query`: answer a View. The body is a View, or `{"link": "<an /explore link>"}`.

```sh
curl -s https://basket.viktorbarzin.me/api/v1/query -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"show":"index","countries":["GB"],"categories":["dairy-eggs"]}'
```

- `GET /api/v1/export.csv`: any View as a CSV file. `curl -s -G .../api/v1/export.csv --data-urlencode 'view={"show":"prices","countries":["GB"],"types":["butter-250g"]}' -H "authorization: Bearer $TOKEN"`
- `GET /api/v1/types/{slug}`: one Product type across Chains, with 90 days of price history. `curl -s ".../api/v1/types/semi-skimmed-milk-2-pints?country=GB" -H "authorization: Bearer $TOKEN"`
- `GET /api/v1/sources`: every price Source and its status. `curl -s ".../api/v1/sources?country=BG" -H "authorization: Bearer $TOKEN"`
- `GET /api/v1/due`: the linked Shopper's Due list for a Country: each Product type they need by the open Trip's date, how many packs, and why (`rhythm` or `added`). Without `country`, it uses the Country of their latest Receipt. It needs a linked token (section 3). `curl -s "https://basket.viktorbarzin.me/api/v1/due?country=GB" -H "authorization: Bearer $TOKEN"`
- `GET /api/v1/split`: the linked Shopper's Split of that Due list across My stores: each Store's items and total, the Split total, the cheapest single Store, the Saving, and the items no Store prices. Basket works it out on each call and saves nothing. It needs a linked token. `curl -s "https://basket.viktorbarzin.me/api/v1/split?country=GB" -H "authorization: Bearer $TOKEN"`

Part of an answer from `/api/v1/split`, with ids cut short. Money is in minor units:

```json
{"country":"GB","currency":"GBP","split":{"maxStores":2,"totalMinor":1840,
 "stores":[{"storeId":"3f2a…","name":"Aldi Peckham","totalMinor":1120,
   "items":[{"productTypeId":"9c1e…","productName":"Cravendale Semi Skimmed Milk","sizeLabel":"2,000 ml",
     "quantity":1,"kind":"shelf","costMinor":195,"online":false,"mayIncludeCard":false}]}],
 "cheapestSingle":{"storeId":"3f2a…","totalMinor":2010,"itemsCompared":9},"savingMinor":170,
 "unpriced":[{"productTypeId":"77d0…","reason":"no_fresh_price"}]}}
```

## 7. MCP

The MCP endpoint is `https://basket.viktorbarzin.me/api/mcp` (Streamable HTTP, stateless, JSON answers). It needs the same bearer token. In Claude Code, add it to `.mcp.json`. Tokens last 15 minutes, so let `headersHelper` run a command that prints the header as JSON:

```json
{
  "mcpServers": {
    "basket": {
      "type": "http",
      "url": "https://basket.viktorbarzin.me/api/mcp",
      "headersHelper": "~/.config/basket/token-header.sh"
    }
  }
}
```

The script runs the token request of section 2 and prints `{"Authorization": "Bearer <token>"}`.

Every tool is read only and answers `structuredContent` plus the same JSON as text. Errors answer `isError: true` with the API's `code` and `message`.

| Tool | Example input |
|---|---|
| `get_catalog` | `{"country": "GB"}` |
| `search_products` | `{"q": "мляко", "country": "BG"}` |
| `query_prices` | `{"show": "prices", "countries": ["GB"], "chains": ["gb-tesco"], "categories": ["drinks"], "kinds": ["card"]}` |
| `get_price_index` | `{"countries": ["BG"], "categories": ["bakery"]}` |
| `get_due_list` | `{"country": "GB"}`: the Due list, as `GET /api/v1/due`. Needs a linked token. |
| `get_split` | `{"country": "GB"}`: the Split, as `GET /api/v1/split`. Needs a linked token. |

## 8. SQL views

For agents that query Postgres directly, schema `agent` holds read-only views of shared data. The role is `basket_agent_ro`; its URL is in Vault at `secret/basket`, key `agent_ro_url`. It allows 2 connections and 15 seconds per statement. `\d+ agent.prices` shows a comment on every column.

| View | Holds |
|---|---|
| `agent.countries` | Countries, currencies and time zones |
| `agent.chains` | Chains with their key |
| `agent.stores` | Stores with their Chain key |
| `agent.sources` | Sources with their status |
| `agent.categories` | Categories |
| `agent.product_types` | Product types with Category, size band and reference quantity |
| `agent.products` | Products with Chain key and type |
| `agent.prices` | Every Price interval with unit price and `stale` |
| `agent.current_prices` | Only the Prices current today |
| `agent.price_index_inputs` | Each Chain's best unit price per type and day |

```sql
-- cheapest current semi-skimmed milk per UK Chain, in pence per litre
select chain_key, min(unit_price_minor) as pence_per_litre
from agent.current_prices
where type_slug = 'semi-skimmed-milk-2-pints' and country_code = 'GB' and not stale
group by chain_key order by 2;
```

## 9. Errors

Errors use one envelope: `{"error": {"code": "...", "message": "..."}}`.

| HTTP | Code | When |
|---|---|---|
| 400 | `invalid_view` | The View did not parse, or a filter names a Chain, Category, Product type, Source or Store that does not exist. `details` lists each problem with its path. |
| 400 | `invalid_link` | `{link}` is not an `/explore` link of this Basket. |
| 400 | `bad_cursor` | The cursor belongs to another View. |
| 400 | `link_code_invalid` | The link code is wrong, used or expired. |
| 401 | `unauthorized` | No token, or a bad one. |
| 403 | `access_pending` | Signed in, but not a member. |
| 409 | `agent_not_linked` | A per-Shopper route with an unlinked token. `steps` says how to link. |
| 422 | `view_too_large` | The View took over 5 seconds. Narrow it. |
| 422 | `validation_error` | A query parameter did not parse. |
