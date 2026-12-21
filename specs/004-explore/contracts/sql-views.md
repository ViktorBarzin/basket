# Contract: read-only SQL views (schema `agent`)

For agents that query Postgres directly (agent.read-only-sql). Research R12; tables in data-model.md and 001's data model.

## Access

- Role `basket_agent_ro`, made by infra (`stacks/dbaas`): LOGIN, `CONNECTION LIMIT 2`, `default_transaction_read_only = on`, `statement_timeout = '15s'`, `search_path = agent`. Its URL is in Vault `secret/basket`, key `agent_ro_url`.
- It holds `USAGE` on schema `agent` and `SELECT` on its views, nothing else. The migration grants these inside a `DO` block only if the role exists; a later migration that adds a view repeats the grant.
- The views are owned by the app role and run with its rights, so the agent role never reads a base table.

## Views

Every view has a `COMMENT ON VIEW` and `COMMENT ON COLUMN` text; `\d+ agent.prices` shows them. Money columns end in `_minor`; unit prices are per kg, per L or per piece in minor units.

| View | Columns |
|---|---|
| `agent.countries` | `code, currency, time_zone` |
| `agent.chains` | `key, country_code, slug, name, loyalty_card_name` |
| `agent.stores` | `id, chain_key, name, city, settlement_code, address` |
| `agent.sources` | `slug, country_code, chain_key, kind, coverage, status, last_good_run_at, freshness_days` |
| `agent.categories` | `slug, name_en, name_bg, sort_order` |
| `agent.product_types` | `slug, name_en, name_bg, category_slug, unit, band_min, band_max, reference_quantity` |
| `agent.products` | `id, chain_key, code, name, brand, size_quantity, size_unit, pack_count, ean, type_slug` |
| `agent.prices` | `price_id, product_id, chain_key, country_code, store_id, type_slug, category_slug, source_slug, source_kind, kind, amount_minor, unit_price_minor, unit, online, may_include_card, valid_from, valid_to, seen_from, seen_to, last_seen, stale` |
| `agent.current_prices` | the columns of `agent.prices`, only Prices current today |
| `agent.price_index_inputs` | `country_code, day, chain_key, type_slug, category_slug, reference_quantity, best_unit_no_card, best_unit_with_card, product_id_no_card, product_id_with_card` |

Not exposed: Receipts, Receipt lines, Purchases, Trips, Due edits, My stores, Loyalty cards, Pinned brands, Splits, agent links, auth tables, `store.added_by_sub`, `price.receipt_line_id`, `run_id`, `product.raw`, `source.settings`.

## Worked example (in the guide)

```sql
-- cheapest current 1 L semi-skimmed milk per London Chain
select chain_key, min(unit_price_minor) as pence_per_litre
from agent.current_prices
where type_slug = 'semi-skimmed-milk-2-pints' and country_code = 'GB' and not stale
group by chain_key order by 2;
```

## Tests

- `agent.read-only-sql: the agent role reads every agent view and nothing in public`: the test creates `basket_agent_ro` in the test database, runs the migration, then as that role selects from each view and gets `permission denied` on `public.price` and on an `insert`.
- `agent.read-only-sql: no agent view has a Shopper column`: no column named `*_sub`, `owner_*` or `receipt_*` in `information_schema.columns` for schema `agent`.
- `agent.guide: the guide names every agent view`.
