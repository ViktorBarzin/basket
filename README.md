# Basket

Basket learns what a Shopper buys from photographed receipts, lists what is
due again, and splits that list across the Shopper's own stores at the lowest
total. It covers the UK (prototyped in London first) and Bulgaria. The words
are in [GLOSSARY.md](GLOSSARY.md), the decisions in [docs/adr/](docs/adr/),
the behaviour in [specs/](specs/) and the evidence in
[docs/research/](docs/research/).

It runs on the default app stack (ADR-0001 in app-kit): TanStack Start on Bun,
Drizzle on the shared Postgres, Authentik sign-in through app-side OIDC,
realtime over LISTEN/NOTIFY and SSE. It runs on the homelab cluster at
https://basket.viktorbarzin.me (invite-only), with a pg-boss worker that
collects Prices and a small Python sidecar (`fetcher/`) for chains that check
Chrome's network fingerprint. Agents use `/api/v1`, the MCP endpoint at
`/api/mcp` and the guide in [docs/agents.md](docs/agents.md). Infra:
`stacks/basket` and `docs/architecture/basket.md` in the infra repo.

Run `bun run seed:fixtures` against a local database to load saved chain
answers, so the pages have Prices to show.

## On Cloud

On Cloud there are no infra steps: Cloud builds and deploys every push to
`master`, signs people in and runs the database. [AGENTS.md](AGENTS.md) has
the agent and code conventions; its "On Cloud" section covers working on
this app there, and "Test locally first" lists the checks to run before a
push.

## Requirements

Bun 1.4.3 or newer (`packageManager` in `package.json`). On the devvm,
`~/.bun/bin/bun` is 1.3.11 and comes first on PATH, so run
`/usr/local/bin/bun` or put `/usr/local/bin` first; `bun run` scripts call
whichever `bun` is first on PATH, and the server and `rename` refuse to start
on an older one.

## Run locally

With a Postgres you can reach (a throwaway `docker run -e
POSTGRES_PASSWORD=dev -p 127.0.0.1:5433:5432 postgres:18` works):

```sh
bun install
export DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/postgres
bun run build && bun run migrate          # applies drizzle/ and the seed to that database
bun run seed:fixtures                     # every Source against its saved responses, no live request
DEV_USER=me PORT=3100 bun run dev         # http://127.0.0.1:3100, signed in as "me"
```

`bun run collect --source <slug> --fixtures` runs one Source against its
fixtures and prints the Run; without `--fixtures` it sends live requests, so
run one Source at a time and read its Run before the next. `bun run worker`
starts the pg-boss schedules. Both need `bun run build` first. A fixtures
run makes no Claude call: an adapter that asks Claude gets its saved answer
in `fixtures/claude-<model>.json`. After the runs, `seed:fixtures` gives the
Products their Product types from a saved `types.assign` answer,
`src/server/types/fixtures/saved-types.json`, so the type pages and the UK
and Bulgarian Price index have rows. A Product that file does not name waits
for `types.assign` in `bun run worker`, which calls Claude. When a new
fixture adds Products, add their names to that file.

The fetch sidecar in `fetcher/` (Python, curl_cffi) sends the requests that
need Chrome's TLS fingerprint. Its tests:
`(cd fetcher && UV_PROJECT_ENVIRONMENT=/dev/shm/basket-fetcher/venv uv run pytest)`.

`DEV_USER` stands in for sign-in only while `NODE_ENV` is `development` or
`test` and no OIDC client is configured; `bun run dev` sets
`NODE_ENV=development`. Tests: `TEST_DATABASE_URL=<admin url> bun run test`
(each test makes and drops its own database), then `bun run test:e2e`. The
end-to-end tests need Playwright's browser, which a fresh home directory
lacks; install it once with `bunx playwright install chromium-headless-shell`.
If that install fails with `ENOSPC`, the temp directory is full: run it with
`TMPDIR=/dev/shm` (AGENTS.md, "Test locally first"). The test run itself keeps
its temp files in `/dev/shm`.

## Off Cloud

To run the app on the homelab cluster without Cloud, follow
[docs/new-app.md](docs/new-app.md): the rename, the infra steps, the GitHub
mirror and CI, in order.

This template is generated. Its source of truth is `template/` in
[viktor/app-kit](https://forgejo.viktorbarzin.me/viktor/app-kit), where it
builds and its HTTP and Playwright tests run against the `@viktorbarzin/*`
packages in the same commit. `scripts/export-template.ts` there refreshes
`viktor/app-template` after the packages are published, replacing each
`workspace:^` range with `^<published version>` and writing `bun.lock`.
Change the template in app-kit, not in `viktor/app-template`. Until those
packages are on Forgejo's npm registry and the export has written
`bun.lock`, the template's own build fails at its first step with "publish
@viktorbarzin packages first". `bunfig.toml` points the `@viktorbarzin` scope
at that registry.
