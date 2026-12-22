# Contract: pages and server functions

Server functions live in `src/server/explore.functions.ts`, `categories.functions.ts` and `agents.functions.ts`; each calls `requireMember(getRequest())`. Query keys in `src/lib/query-keys.ts`: `exploreKeys`, `indexKeys` (both under 001's `priceKeys.all`), `categoryKeys`, `agentKeys`. Category moves are shared and publish to `null`; agent links are the Shopper's own and publish to their `sub`.

## Pages

| Route | Shows | Requirements |
|---|---|---|
| `/explore` | Search params are the View (contracts/view.md). A filter bar (Country, Chains, Stores, Categories, Product types, brands, kinds, sources, date range or "current", stale, search text), a "My cards" switch, tabs **Index**, **Prices**, **Groups**, **Pivot**, and "Copy link", "Export CSV", "Use from an agent" (shows the same View as a curl call and an MCP tool call). | explore.*, index.*, agent.same-queries |
| `/explore`, Index tab (default) | A grid: Categories as rows, Chains as columns. Each cell: the total in the Country's currency, "+8%" against the cheapest, and coverage "covers 12 of 15". A ranked row says "compared on 4 shared items", and the lead says totals price a typical size of each shared type. The cheapest cell per row is marked with a filled badge and "cheapest"; unranked cells are greyed; a row with fewer than 3 shared types says "too few shared items to rank"; a row with one Chain over the coverage bar shows its total, no badge, and says only one Chain has enough data. On a phone the Groups tab shows one card per group with all four figures and sort buttons. A cell marked "card" when Card prices are in its total. Clicking a cell opens the Prices tab filtered to that Category, Chain and the shared types behind its total. When the rows are from an earlier day than asked, the grid says "as of <day>". A Country with no index yet says so, with no filter to clear. On a phone each Category is a card with its Chains ranked. | index.per-chain-per-category, index.like-for-like, index.cards-toggle |
| `/explore`, Prices tab | A paged table of Price rows: Product, Chain, Store, type, Category, kind, price, unit price, source, labels "online", "stale" (greyed), "may need a card", and "Seen", the day last seen (first seen on hover). Column headers sort. On a phone each Price is a card with the unit price first, and the filter bar folds behind "Filters (n)". | explore.filters, fresh.stale-after-limit |
| `/explore`, Groups tab | Pick up to 3 group fields; table of groups with count, min, median, max unit price and unit. Without Product type in the groups, a note says the unit prices mix Product types. | explore.group-and-sort |
| `/explore`, Pivot tab | Pick rows, columns and value (min, median, max, count); a grid of cells; "mixed units" cells show a count. The default is Product types by Chains. The lowest cell per row is marked only when each row is one Product type (rows type or product, or one type in the filter); otherwise a note says the cells mix Product types. | explore.pivot |
| empty view | "No prices match. The **kinds** filter removed the last rows." with a button that clears that filter. | spec edge case |
| `/categories` | Each Category with its Product types; a "Move to" select per type. | category.every-type-has-one |
| `/types` (001) | Search box searches Product types and Products in Bulgarian or English; results show both. The header search box goes here. | explore.search |
| `/types/$typeId` (001, extended) | 001's ranked rows, plus the Category with "change", and a price history chart: one step line per Chain, last 90 days, stale stretches dashed. | explore.product-type-page |
| `/agents` | The agent guide (`docs/agents.md`, shown as preformatted text below the controls); "Link an agent" shows a one-time code and its expiry; a list of linked agents with username, linked and last used dates, and "Unlink". | agent.guide, agent.token-required |

The filter bar debounces text input by 250 ms. Each change replaces the URL (`navigate({search, replace: true})`), and the table keeps the old rows on screen until the new ones arrive (`placeholderData: keepPreviousData`).

Test ids: `index-grid`, `index-row`, `index-cell`, `cheapest-badge`, `coverage`, `cards-switch`, `explore-tab-<show>`, `explore-table`, `explore-row`, `explore-empty`, `emptied-by`, `export-csv`, `copy-link`, `agent-call`, `group-row`, `pivot-cell`, `category-row`, `move-category`, `type-history-chart`, `search-results`, `link-code`, `agent-link-row`. The "Replacing the example" e2e tests drive 001's home page (001 tasks T086, T087); the HTTP plumbing tests call `/api/v1/query`.

## Server functions

| Function | Input | Output |
|---|---|---|
| `runViewFn` | `View` | `ViewAnswer` (calls `runView`, the function `/api/v1/query` and MCP call) |
| `searchCatalog` | `{q, country?, limit?}` | as GET `/api/v1/search` |
| `getCatalog` | `{country?}` | as GET `/api/v1/catalog` |
| `getTypeHistory` | `{typeId, country, days?}` | `history` of GET `/api/v1/types/{slug}` |
| `listCategories` | `{}` | Categories with their types |
| `moveTypeCategory` | `{typeId, category: slug}` | `{typeId, category}`; writes `category_move`, publishes `categoryKeys.all`, `typeKeys.all`, `indexKeys.all` to `null`, queues `index.refresh` |
| `createAgentLinkCode` | `{}` | `{code, expiresAt}` |
| `listAgentLinks` | `{}` | `{agentSub, agentUsername, createdAt, lastUsedAt}[]` |
| `unlinkAgent` | `{agentSub}` | links; only the owning Shopper's row is deleted |

## Product events

`explore.viewed {show}`, `explore.exported {show, rows}`, `agent.linked`. No View contents and no search text go to telemetry.
