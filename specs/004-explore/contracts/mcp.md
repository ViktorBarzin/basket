# Contract: MCP at `/api/mcp`

Streamable HTTP, stateless, JSON answers (research R11). `@modelcontextprotocol/sdk` 1.32.3.

## Mounting

`src/routes/api/mcp.ts`, `createFileRoute("/api/mcp")({ server: { handlers: { POST, GET, DELETE } } })`. Each handler:

1. `appAuth.handleApi(request, async (user) => …)`: 401 without a token or session, as `/api/v1`.
2. `resolveShopper(user)`.
3. `buildMcpServer(shopper)` from `src/server/agent/mcp.server.ts`: a new `McpServer({name: "basket", version: SERVICE_VERSION}, {instructions})` with the tools below bound to that Shopper.
4. A new `WebStandardStreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true})`, `server.connect(transport)`, then `return transport.handleRequest(request)`.

GET and DELETE answer 405 from the route itself, with `allow: POST`: the SDK's stateless transport would open an event stream on GET. Nothing is kept between requests. `/api/mcp` is in `known` in `src/start.ts`.

`instructions`: "Basket compares grocery prices in the UK and Bulgaria. Call get_catalog first for valid chain, category and source keys. Prices are never compared across Countries. Read /api/v1/guide.md for worked examples."

## Tools

Every tool has `annotations: {readOnlyHint: true, openWorldHint: false}`, an `inputSchema` and `outputSchema` taken from the same zod objects as `/api/v1` (registry entries), and answers `{structuredContent, content: [{type: "text", text: JSON}]}`. Errors answer `isError: true` with the same `code` and `message` as the API.

| Tool | Input | Output | Same as | Requirement |
|---|---|---|---|---|
| `get_catalog` | `{country?}` | catalog | GET `/api/v1/catalog` | agent.self-describing |
| `search_products` | `{q, country?, limit?}` | `{types, products}` | GET `/api/v1/search` | agent.tools, explore.search |
| `query_prices` | `View` (any `show`) | `ViewAnswer` | POST `/api/v1/query` | agent.tools, agent.same-queries |
| `get_price_index` | `View` with `show` fixed to `"index"` (the schema's `index` subset: countries, chains, stores, categories, day, cards, minCoverage, sort) | `ViewAnswer` of `PriceIndexRow` | POST `/api/v1/query` with `show: "index"` | agent.tools, index.* |
| `get_due_list` | `{country?}` | 002 Due list | GET `/api/v1/due` | agent.tools |
| `get_split` | `{country?}` | 003 Split | GET `/api/v1/split` | agent.tools |

`get_due_list` and `get_split` on an unlinked token answer `isError: true`, code `agent_not_linked`, with the link steps.

## Tests

- `agent.tools: tools/list names the six tools with input and output schemas`: an MCP `Client` with `StreamableHTTPClientTransport` against the built server and a mock-Authentik token.
- `agent.token-required: /api/mcp answers 401 without a token`.
- `outcome.agent-matches-ui: <question>`: for each of the 10 questions, `tools/call` `structuredContent.rows` equals `runViewFn` rows and `/api/v1/query` rows.
- `agent.token-required: get_split on an unlinked agent says agent_not_linked`.

## Client setup (in the guide)

Claude Code `.mcp.json` entry, type `http`, url `https://basket.viktorbarzin.me/api/mcp`, with the `Authorization` header produced by a command that runs the token request in contracts/api-v1.md, because tokens last 15 minutes. The build checks the current Claude Code MCP config field for a header command (`headersHelper` at the time of writing) and writes the guide from what it finds.
