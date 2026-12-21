# Contract: fetch sidecar

The Python service in the worker pod (`fetcher/`, image `ghcr.io/viktorbarzin/basket-fetch`). It listens on `127.0.0.1:8081` only and has no other client than the worker container in the same pod. It keeps no state, sends exactly one upstream request per call and never retries. Research R3, R5, R6.

## POST /fetch

Request (JSON):

| Field | Type | Rules |
|---|---|---|
| url | string | `https://` only |
| method | `GET`, `POST`, `PUT` | |
| headers | object of string | sent as given, after the impersonation defaults |
| body | string or null | sent as UTF-8 |
| impersonate | string | curl_cffi target, default `chrome` |
| cookies | object of string | for M&S `MS_FOOD_STORE` |
| egress | `direct` or `london` | `london` uses `LONDON_PROXY_URL`; unset gives 503 `egress_unavailable` |
| timeout_s | int | 1 to 60, default 30 |

Response 200 (JSON), for every upstream answer, whatever its status:

| Field | Type |
|---|---|
| status | int, the upstream status |
| headers | object of string |
| body_base64 | string |
| final_url | string |
| elapsed_ms | int |

Errors: 400 invalid request; 502 `{"error":"timeout"|"network", "detail": "..."}` when no upstream answer came; 503 `{"error":"egress_unavailable"}`. The worker counts 502 as `timeout` or `network` in `requests_by_status`.

## POST /pdf/pages

Request: `{"url": "https://...", "egress": "direct"}`. Downloads the PDF once (same one-attempt rule) and returns

```json
{"status": 200, "sha256": "...", "pdf_base64": "...", "pages": [{"index": 0, "text": "...", "jpeg_base64": null}]}
```

`jpeg_base64` is set only for a page with no text layer, rendered at 1568 px on the long edge. `status` is the upstream status; on a non-200 the `pages` list is empty.

## GET /healthz

`200 ok`. Used as the container's liveness probe.
