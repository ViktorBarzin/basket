# sainsburys-api fixtures

The one live probe on 2026-12-21 at 23:15 UTC (`GET /groceries-api/gol-services/product/v1/product?filter[keyword]=mature%20cheddar` through the curl_cffi sidecar, `impersonate="chrome"`) got Akamai's 403 "Access Denied" page. Following the probe rule, no second request was sent.

So `search-mature-cheddar.json` is synthetic. It is built from the field names that public clients of this endpoint read (`products[]`, `product_uid`, `name`, `retail_price.price`, `unit_price`, `nectar_price`, `promotions[].strap_line`, `original_price`, `is_nectar`), not captured. Its `_note` field says so. Replace it with a real capture once a route answers 200, such as chrome-service over CDP (research R3).
