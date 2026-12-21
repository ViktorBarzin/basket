# Contract: the agent guide

`src/content/agent-guide.md`, served at `GET /api/v1/guide.md` and rendered on `/agents` (research R14). At most about 2 pages. Plain sentences, one worked example per item (agent.guide).

## Outline

1. **What Basket is**: two lines. Prices are per Country and are never compared across Countries.
2. **Get a token**: the service account, the `client_credentials` request (contracts/api-v1.md example), tokens last 15 minutes.
3. **Link to a Shopper**: the Shopper opens `/agents`, makes a code, the agent sends `POST /api/v1/agent-link`. Without a link the agent sees shared prices only.
4. **Learn the keys**: `GET /api/v1/catalog` or MCP `get_catalog`.
5. **The View**: the fields in one table, and the rule that a browser link and an API body are the same View. Example: question 4 of contracts/questions.md as JSON and as a browser link.
6. **HTTP routes**: one line and one example per `/api/v1` route.
7. **MCP**: the URL, the Claude Code config entry, one example call per tool.
8. **SQL views**: how to get `agent_ro_url`, the view list, the example from contracts/sql-views.md.
9. **Errors**: the codes table.

A test (`agent.guide: names every route, tool and view`) reads the registry, the MCP tool list and `information_schema.views` for schema `agent`, and fails if the guide misses one.
