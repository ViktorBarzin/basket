# Live probes to grocery chains

One row for each live request Basket's builders send to a chain while they build it. The rule: at most one request per endpoint, to capture a fixture, and stop a chain at its first 401, 403 or 429. The probes of the first research pass are in [2026-12-21-uk-price-sources.md](2026-12-21-uk-price-sources.md) and are not repeated here.

| Date (UTC) | Host | Request | Transport | Status | Fixture | Note |
|---|---|---|---|---|---|---|
| 2026-12-21 22:09 | www.lidl.co.uk | `GET /q/api/search?q=milk&locale=en_GB&assortment=GB&version=2.1.0` | curl_cffi 0.17.1, `impersonate="chrome"`, headers `Accept: application/json, text/plain, */*`, `Accept-Language: en-GB,en;q=0.9`, `Referer: https://www.lidl.co.uk/` | 200 | `src/server/sources/lidl-gb/fixtures/search-milk.json` | Same URL that answered 401 to a plain GET at 21:24. `server: myracloud`, `content-type: application/mindshift.search+json;version=2`, 128,533 bytes, 466 ms, `numFound` 16. |
| 2026-12-21 22:40 | kzp.bg | `GET /upload/208251/<Списък на стоки ... чл. 68п ... ЗЗП>.pdf` | curl, no custom headers | 200 | none (read into `data/kzp-categories.json`) | The government list of the 101 categories, not a chain. 216,104 bytes. |
