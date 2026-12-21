# Contract: metrics and alerts

The web pod serves `/metrics` on port 9090 (`@viktorbarzin/metrics`). These gauges are read from Postgres when Prometheus scrapes, so they survive restarts; every web pod exports the same values. Research R11.

| Metric | Labels | Value |
|---|---|---|
| `basket_source_active` | `source`, `country` | 1 when enabled, not retired and has a route |
| `basket_source_last_good_run_timestamp_seconds` | `source` | end of the latest `ok` Run |
| `basket_source_freshness_seconds` | `source` | `freshness_days * 86400` |
| `basket_source_last_run_outcome` | `source`, `outcome` | 1 for the latest finished Run's outcome, 0 for the others |
| `basket_source_last_run_requests` | `source`, `status` | requests of the latest finished Run by status |
| `basket_kzp_file_last_date_timestamp_seconds` | | date of the newest archived gov ZIP |

## Infra changes (infra repo, not this one)

- `stacks/monitoring/modules/monitoring/prometheus_chart_values.tpl`: add `basket_.+` to the keep allowlist regex of the service-endpoints job.
- Same file, new rule group `Basket`, both `severity: warning`, `subsystem: basket`:
  - `BasketSourceStopped`: `max by (source) (basket_source_last_run_outcome{outcome=~"blocked|failed|empty"}) == 1 and on (source) max by (source) (basket_source_active) == 1`. Description names the source, says how to read its last Runs (`homelab k8s db basket -- "select ... from run where source_id = ..."`), and says not to retry by hand from the devvm.
  - `BasketSourceStale`: `time() - max by (source) (basket_source_last_good_run_timestamp_seconds) > max by (source) (basket_source_freshness_seconds) and on (source) max by (source) (basket_source_active) == 1`, `for: 30m`.
- Viktor switches group `Basket` on at notify.viktorbarzin.me.
