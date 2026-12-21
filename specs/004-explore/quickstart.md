# Quickstart: Explore prices

How to prove the Explore area works, locally first and then live. Shapes are in `data-model.md` and `contracts/`; the 10 questions are in `contracts/questions.md`.

## Prerequisites

- 001 is built far enough to have Prices: its schema, `current_price`, the comparison pick and fixture collection.
- Bun 1.4.3 at `/usr/local/bin/bun` (put `/usr/local/bin` first on PATH).
- A throwaway Postgres 18 with its admin URL in `TEST_DATABASE_URL` and `DATABASE_URL`.
- `bunx playwright install chromium-headless-shell` once.

## Local checks

```sh
export PATH=/usr/local/bin:$PATH
bun run check && bun run build && bun run typecheck
TEST_DATABASE_URL=$DATABASE_URL bun run test
TEST_DATABASE_URL=$DATABASE_URL bun run test:e2e
```

Expected: every test passes and none is skipped. `bun run test 2>&1 | grep -cE 'category\.|index\.|explore\.|agent\.|outcome\.'` counts this area's tests; every requirement and outcome ID of `spec.md` appears at least once, except the two checked by hand below.

## Scenario checks against the dev server

Start it with fixture data: `bun run build && bun run migrate`; load a fixture day with 001's `bun run collect --source <slug> --fixtures` for `asda-algolia`, `aldi-search` and `tesco-xapi`, and `bun run collect --source kzp-file --zip <fixture zip>`; then `DEV_USER=me PORT=3100 bun run dev`.

| Story | Do | Expect |
|---|---|---|
| 1, compare Chains | open `/explore` | the Index grid for the UK: Categories by Chains, totals, "+n%", coverage "n of m", one "cheapest" badge per ranked row |
| 1, coverage | find a Chain with fewer types in a Category | its cell shows its coverage; the row's totals use only the shared types; a Chain under half coverage is greyed and unranked |
| 1, cards | turn on "My cards" after adding a Clubcard on `/stores` | Tesco cells change and show "card" |
| 2, slice | build question 4 by hand; open its link in a new private window | the same view and rows; the URL holds every choice (the e2e test covers a second Shopper, since `DEV_USER` is one Shopper) |
| 2, export | "Export CSV" on that view | a file whose rows equal the table's rows, page after page |
| 2, type page | open a Product type from a row | Products across Chains by unit price, the 90-day chart with one line per Chain |
| 2, empty | add a brand that does not exist | "No prices match" naming the brands filter |
| 2, two Countries | remove the Country filter on the Groups tab | Country is the first group column; nothing is summed across Countries |
| 3, agent | `curl -s localhost:3100/api/v1/openapi.json \| jq '.paths \| keys'` | every `/api/v1` route |
| 3, same rows | `curl -s -X POST localhost:3100/api/v1/query -H 'content-type: application/json' -d '<question 4 View>'` with a dev session cookie | the rows the browser shows |
| 3, MCP | `bunx @modelcontextprotocol/inspector` against `http://localhost:3100/api/mcp` | six tools; `get_price_index` for GB dairy answers the grid's row |

## Live checks (after deploy)

1. Infra applied (plan.md, "Infra changes"): `Basket Agents` group, `client_credentials` grant, `basket_agent_ro` role, `connection_limit = 12`.
2. One token request for the test agent account (research R9 risk). Stop and ask Viktor if Authentik answers with an error about the client secret.
3. Link the agent from `/agents`, then `curl` `/api/v1/me`: `linked: true`.
4. `psql "$(homelab vault kv get secret/basket --field agent_ro_url)" -c 'select count(*) from agent.current_prices'` gives a number; `insert into agent.prices …` fails.
5. **outcome.agent-answers-cold**: start a blind agent through claude-agent-service (no repo, no code), give it only the address, the token command and the 10 questions; compare its answers with `contracts/questions.md`. Record the result in the PR or commit body.
6. **outcome.any-question-one-view**: one person who has not used Basket answers the 10 questions on `/explore`; time each; all under 30 s.
7. **outcome.explore-fast** live: open question 4, change the kinds filter, read the `http_request_duration_seconds` histogram for the server function on Grafana; p95 under 1 s.
