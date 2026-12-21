# lidl-gb-leaflet fixtures

- `overview.json`: the answer to one plain GET of `https://endpoints.leaflets.schwarz/v4/overview?client_locale=lidl/en-GB&region_id=0` on 2026-12-21 at 23:19 UTC, as captured.
- `pdf-pages-01a27fb5-957e-73cf-ae87-b61d30c04143.json`: the fetch sidecar's `/pdf/pages` answer for the "Lidl Weekly 24/12-30/12" flyer (England), cut down to keep the repo small:
  - `pages` keeps 3 of the 32 pages (indexes 1, 13 and 14), with their text as captured.
  - `pdf_base64` is a 2-page stand-in PDF of 1 KB, and `sha256` is the stand-in's hash. The captured PDF was 11,532,361 bytes with sha256 `005a5a5b28a91411af68fa9cd9ce18d8e9ea70dc2870a4c0903d9533dd970943`.
- `claude-haiku.json`: the `leaflet.offers` answer that `bun run collect --fixtures` gives every page, so a fixtures run makes no Claude call. It is written by hand from two offers printed on the kept pages, not a recorded Claude answer.
