# UK prices come from the chains' own website endpoints

The UK has no open grocery price data, and no chain offers a public price API. Tesco's terms forbid building a price dataset, and Asda's bar commercial access. Viktor accepted that risk on 2026-12-21 for a private prototype tested in London. Basket reads the JSON endpoints that the chains' own websites call: Asda and Iceland search indexes, Aldi's and Morrisons' product APIs, and requests that imitate Chrome's network fingerprint for Tesco, Sainsbury's and Waitrose, which sit behind Akamai. A chain that still blocks gets its requests sent out through the London home connection. Lidl publishes only weekly leaflets. A legal check comes before UK prices are shown to anyone outside invited Shoppers.

## Considered options

- **Rendered pages through our UK VPN.** Tesco, Sainsbury's, Asda and Aldi each returned 403 on one request on 2026-12-21. VPN exits score badly with anti-bot systems.
- **Receipts and the Tesco Clubcard export only.** Legal and simple, but it prices only what the Shopper already bought, at the Store where they bought it.
- **BasketScout's keyless API.** It covers 10 chains with card prices, but it is a competitor's service with a 600-request limit.

## Consequences

The endpoints change without notice. Each UK source needs a daily check that alerts when it stops returning prices, so a stale Price is never shown as current.
