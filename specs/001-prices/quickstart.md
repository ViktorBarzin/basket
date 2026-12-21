# Quickstart: Prices

How to prove the Prices area works, locally first and then live. Shapes are in `data-model.md` and `contracts/`.

## Prerequisites

- Bun 1.4.3 at `/usr/local/bin/bun` (put `/usr/local/bin` first on PATH).
- A throwaway Postgres: `export DATABASE_URL=$(devpg start --image postgres:18)`, and `TEST_DATABASE_URL` set to the same admin URL.
- Python 3.13 with `uv` for the sidecar tests.
- `bunx playwright install chromium-headless-shell` once.

## Local checks

```sh
cd /home/wizard/code/basket
bun install
bun run check && bun run build && bun run typecheck
TEST_DATABASE_URL=$DATABASE_URL bun run test
TEST_DATABASE_URL=$DATABASE_URL bun run test:e2e
(cd fetcher && uv run pytest)
```

Expected: every test passes and none is skipped. Test names start with requirement IDs; `bun run test 2>&1 | grep -c 'collect\.\|price\.\|type\.\|fresh\.'` counts them.

## Scenario checks (fixtures, no live requests)

| Story | Run | Expect |
|---|---|---|
| 1, UK prices | `bun run collect --source asda-algolia --fixtures` then the same for `tesco-xapi`, `aldi-search`; open `/types/<semi-skimmed milk 2 pints>` with `DEV_USER=me bun run dev` | one row per Chain, unit price per litre, kind and source shown; Tesco shows a Shelf and a Card row; a 1 pint and a 4 pint bottle ranked by price per litre |
| 2, BG prices | `bun run collect --source kzp-file --zip src/server/sources/kzp-file/fixtures/2026-12-20-sample.zip`; open "fresh milk 3%, 1 L" with a Sofia Store picked | the Store's Shelf and Promo prices from the file; an eBag fixture Price for a Product not in the file shows "online"; a Product with both shows the file's Price |
| 3, correct a type | on `/products/<flavoured milk>`, move it to "flavoured milk drink"; rerun the collect command | it shows under the new type at once and keeps it after the rerun |
| 4, stopped source | `bun run collect --source tesco-xapi --fixtures --fixture-status 403` | Run `blocked` with `stop_status 403`, one request sent; `/sources` shows `blocked`; `curl -s 127.0.0.1:9090/metrics \| grep basket_source_last_run_outcome` shows `outcome="blocked"} 1`; after moving the clock past 2 days, the type page labels Tesco rows "stale" and leaves them out of ranking |

`bun run collect` is the entrypoint `src/entrypoints/collect.ts`, bundled like `migrate.ts`. With `--fixtures` it uses the fixture transport.

## Live checks (after deploy, budgeted)

Each live source run sends at most its `max_requests`. Run one source at a time and read its Run before the next.

```sh
homelab k8s db basket -- "select slug, enabled from source order by slug"
kubectl -n basket exec deploy/basket-worker -c worker -- bun entrypoints/collect.js --source asda-algolia
homelab k8s db basket -- "select outcome, prices_seen, requests_by_status, stop_reason from run order by started_at desc limit 1"
```

Expected: `ok` with Prices seen. Then open https://basket.viktorbarzin.me/types, pick "semi-skimmed milk, 2 pints", screenshot it, and check three rows against each Chain's website by hand (Independent Test of story 1). For the gov file, check `kzp_file` has today's row and `bucket kzp/<date>.zip` exists. For alerts, check `basket_source_*` series in Prometheus and the `Basket` group in the rules list.
