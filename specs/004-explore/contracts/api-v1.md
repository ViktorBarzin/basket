# Contract: `/api/v1`

Server routes under `src/routes/api/v1/`. Each calls `appAuth.handleApi(request, …)` (bearer JWT, else session cookie), validates input with zod through `readJson` or `readQuery`, and resolves the Shopper with `resolveShopper(user)` (data-model.md). Every route is in `src/server/agent/registry.server.ts`, which also builds `openapi.json` (research R10). All routes are read only except `agent-link`. Each is added to `known` in `src/start.ts` so its metrics carry its path.

## Routes

| Method, path | Token | Input | Answer | Requirements |
|---|---|---|---|---|
| GET `/api/v1/openapi.json` | no | | OpenAPI 3.1 document | agent.self-describing |
| GET `/api/v1/guide.md` | no | | the agent guide, `text/markdown` | agent.guide |
| GET `/api/v1/me` | yes | | `{username, via, linked, ownData}`: `ownData` is true for a session and for a linked token | agent.token-required |
| POST `/api/v1/agent-link` | yes, token only | `{code}` | `{linked: true, shopperUsername}`; 400 `link_code_invalid` | agent.token-required |
| GET `/api/v1/catalog` | yes | `?country=` | Countries, Chains (key, name, card name), Categories (slug, names, type count), Sources (slug, kind, status), kinds, fields, sort keys | agent.self-describing |
| GET `/api/v1/search` | yes | `?q=&country=&limit=` (q 1 to 80 chars, limit 1 to 50, default 20) | `{types: {slug, nameEn, nameBg, category, unit}[], products: {id, name, brand, chain, type, sizeLabel}[]}` | explore.search |
| POST `/api/v1/query` | yes | `View` or `{link}` (contracts/view.md) | `ViewAnswer` | agent.same-queries, explore.* |
| GET `/api/v1/export.csv` | yes | `?view=<View as JSON>` | `text/csv` stream, `content-disposition: attachment; filename="basket-<show>-<date>.csv"` | explore.export |
| GET `/api/v1/types/{slug}` | yes | `?country=&days=` (days 7 to 365, default 90) | `{type, category, rows: PriceRow[], outsideBand: PriceRow[], history: {chain, points: {day, unitPriceMinor, stale}[]}[]}` | explore.product-type-page |
| GET `/api/v1/due` | yes, linked | `?country=` | 002's `getDueList` answer, read-only (no Trip is made; `trip` is null until the Shopper opens the Due list) | agent.tools |
| GET `/api/v1/split` | yes, linked | `?country=` | 003's `Split` for the open Trip of that Country, computed without storing a snapshot or sending `split.opened`; until 003 lands, 501 `not_available_yet` | agent.tools |

"Linked": a token whose agent has no `agent_link` answers 409 `agent_not_linked` with `{steps}` naming `/agents` and `agent-link`. A session user is always its own Shopper.

## Errors

The `@viktorbarzin/runtime` envelope `{error: {code, message, details?}}`.

| HTTP | code | Source |
|---|---|---|
| 401 | `unauthorized` | no or bad token (`@viktorbarzin/auth`) |
| 403 | `access_pending` | signed in, not a member |
| 409 | `agent_not_linked` | per-Shopper route, unlinked token |
| 400, 422 | view errors | contracts/view.md |
| 501 | `not_available_yet` | `/split` before 003 lands |

## OpenAPI document

- `openapi: "3.1.0"`, `info.title: "Basket"`, `info.version` the image's `SERVICE_VERSION`, `info.description` a three-line summary that links `/api/v1/guide.md` and names `/api/mcp`.
- `servers: [{url: <public origin>}]`; `components.securitySchemes.bearer` is HTTP bearer, JWT, with a description of the `client_credentials` steps.
- Each operation has `operationId` (the MCP tool name where one exists), `summary`, a request schema and a 200 response schema from `z.toJSONSchema(schema, {io})`, one example, and the error responses above.
- `View` and the row schemas are `components.schemas` entries referenced by `$ref`.

Tests: every `/api/v1` path in `src/routeTree.gen.ts` is in the registry; every registry entry's example parses with its input schema; every route's live answer in the HTTP tests parses with its output schema; the document is valid OpenAPI 3.1 (parsed with a JSON Schema check of the 3.1 meta-schema, kept as a test fixture).

## Example

```sh
TOKEN=$(curl -s https://authentik.viktorbarzin.me/application/o/token/ \
  -d grant_type=client_credentials -d client_id=$BASKET_CLIENT_ID \
  -d username=$AGENT_USER --data-urlencode password=$AGENT_APP_PASSWORD \
  -d scope='openid profile' | jq -r .access_token)

curl -s https://basket.viktorbarzin.me/api/v1/query -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{"show":"index","countries":["GB"],"categories":["dairy-eggs"],"cards":true}'
```
