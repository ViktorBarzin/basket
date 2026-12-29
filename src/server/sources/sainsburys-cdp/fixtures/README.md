# sainsburys-cdp fixtures

`search-milk.html` is the Sainsbury's search page for "milk" as the server sent it on 2026-12-29 at 22:59 UTC, loaded once through the cluster's headed Chrome from the Sofia egress with a clean context (`https://www.sainsburys.co.uk/gol-ui/SearchResults/milk`, which redirects to `/groceries/search?searchTerm=milk`). The page answered 200.

The saved file keeps only the page's `<script>self.__next_f.push(...)</script>` tags, verbatim and in order, inside an empty HTML shell. Those tags carry the Next.js flight payload that the adapter reads; the rest of the 3 MB page (CSS, markup, SVG) is dropped to keep the fixture small. The payload holds the 55 products of the first page as the groceries-api product records, in the `products` of the page's `productImpressions` event.
