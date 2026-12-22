# Feature Specification: Prices

**Feature Branch**: `001-prices`

**Created**: 2026-12-21

**Status**: Draft

**Input**: User description: "Basket keeps a daily Price for every Product at every Store it can see, in the UK (built first, prototyped in London) and Bulgaria, from the chains' own website endpoints, the Bulgarian government's daily price file and online shops. Each Price has a kind and a source; in-store prices win over online prices. Basket keeps its own list of Product types, Claude assigns Products to them, and Shoppers correct mistakes. Comparison is by unit price within a size band. Stale sources are detected daily; the government file is archived from day one; requests to each source are budgeted."

Capitalised terms (Product, Product type, Store, Chain, Price, Shopper) are defined in `GLOSSARY.md`. Why UK prices come from the chains' own website endpoints: `docs/adr/0001-uk-prices-from-chain-json-endpoints.md`. Why Basket keeps its own Product types: `docs/adr/0002-own-product-type-list.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See today's UK prices for a Product type (Priority: P1)

A Shopper in London opens a Product type, such as "semi-skimmed milk, 2 pints", and sees the price per litre at each UK Chain, with the kind of price (shelf, promo, card), where it came from and when it was seen.

**Why this priority**: The London prototype comes first. Every later feature (the Due list, the Split) needs current UK prices.

**Independent Test**: Run one daily collection for the UK, open a common Product type, and check its prices against each Chain's website by hand.

**Acceptance Scenarios**:

1. **Given** a daily UK collection has run, **When** a Shopper opens "semi-skimmed milk, 2 pints", **Then** they see one row per Chain that sells it, each with unit price, price kind, source and date seen.
2. **Given** Tesco offers a Clubcard price, **When** the Shopper views the Product, **Then** both the Shelf price and the Card price are shown and labelled.
3. **Given** a 1 pint and a 4 pint bottle of the same milk fall in the "milk, 2 pints" size band, **When** prices are compared, **Then** they are ranked by price per litre.
4. **Given** a Source gives a photo for a Product, **When** a Shopper views its Product type, **Then** that Product's row shows the photo; a Product with no photo shows a placeholder.

---

### User Story 2 - See today's Bulgarian prices per Store (Priority: P2)

A Shopper in Sofia opens a Product type and sees the price at each Store, taken from the government daily price file, and online prices for Products the file does not cover.

**Why this priority**: The Sofia family follows the London prototype. The government file gives per-Store prices for all large Chains at no cost.

**Independent Test**: Load one day's government file, open "fresh milk 3%, 1 L" for a chosen Sofia Store, and compare with the file's rows for that Store.

**Acceptance Scenarios**:

1. **Given** today's government file is loaded, **When** a Shopper opens a Product type for a Sofia Store, **Then** they see that Store's Shelf price and Promo price from the file.
2. **Given** a Product is not in the government file but eBag sells it, **When** the Shopper opens its Product type, **Then** the eBag price is shown with the label "online".
3. **Given** a Store has an In-store price from the government file and an Online price for the same Product, **When** Basket picks the price to compare, **Then** it picks the In-store price.

---

### User Story 3 - Correct a wrong Product type (Priority: P2)

A Shopper sees a Product filed under the wrong Product type (for example, a flavoured milk under "fresh milk") and moves it to the right one.

**Why this priority**: Matching across Chains is only as good as its Product types. Corrections keep comparisons honest.

**Independent Test**: Move one Product to another Product type and check that comparisons use the new type and that the next daily run keeps it.

**Acceptance Scenarios**:

1. **Given** a Product was assigned to the wrong Product type, **When** a Shopper moves it, **Then** it appears under the new type at once and no longer under the old one.
2. **Given** a Shopper corrected a Product, **When** the next daily collection sees that Product again, **Then** it keeps the corrected Product type.

---

### User Story 4 - Know when a price source has stopped (Priority: P3)

Viktor learns on the day a source stops returning prices, and Shoppers never see that source's old prices presented as current.

**Why this priority**: The UK endpoints can change without notice (ADR-0001). A wrong "cheapest" answer costs more trust than a missing one.

**Independent Test**: Make one source fail its run, and check that an alert is raised and its prices show as stale.

**Acceptance Scenarios**:

1. **Given** a source returned prices yesterday, **When** today's run gets no prices from it, **Then** Viktor gets an alert naming the source and the reason.
2. **Given** a source's last good run is older than its freshness limit, **When** a Shopper views its prices, **Then** they are marked stale and are not used as current.
3. **Given** a source answers 401, 403 or 429, **When** the run continues, **Then** that source makes no further requests in that run and the answer is reported.

### Edge Cases

- A Product changes size (1 L becomes 900 ml): it is a different Product for comparison, and the unit price follows the new size.
- A Product has no size Basket can read: it gets no unit price and is excluded from comparison until a Shopper or Claude sets its size.
- The government file for a day is missing or late: yesterday's prices stay current until their freshness limit, then go stale.
- The government file's legal duty ends on 9 August 2027: from then on, Bulgarian prices come only from online shops and Receipts, and the file source shows as stopped.
- A Chain lists the same Product under two codes: both are kept and both are assigned to the same Product type.
- A promo has ended but the source still shows it: the Promo price is used only on the dates the source reports it.
- Lidl UK's own product search refuses plain requests: Basket reads Lidl UK through the same Chrome-like route as Tesco, and falls back to the weekly leaflets, whose prices cover only the leaflet's offers and dates.
- The same Product is sold by Chains in two Countries: Products are per Chain, so they are never compared across Countries.

## Requirements *(mandatory)*

### Functional Requirements

**Collection**

- **collect.uk-daily**: Basket MUST collect Prices once a day from every UK Chain it has a source for: Tesco, Sainsbury's, Asda, Morrisons, Aldi, Waitrose, Ocado, Iceland, Co-op, M&S and Lidl.
- **collect.bg-government-file**: Basket MUST load the Bulgarian government's daily per-Store price file every day it is published.
- **collect.bg-online-shops**: Basket MUST collect Prices once a day from every Bulgarian Chain with an online shop: eBag, Kaufland, Billa and Fantastico through Glovo, and T Market.
- **collect.lidl-both-countries**: Lidl MUST be a Chain in both Countries: in the UK from Lidl's own website product data, with its weekly leaflets as the fallback, and in Bulgaria from the government file plus lidl.bg's weekly offers.
- **collect.archive-government-file**: Basket MUST keep every daily government file it downloads, unchanged, for as long as Basket runs.
- **collect.one-attempt-per-run**: Each source MUST make at most one attempt per item per run and MUST stop all requests to that source in that run at its first 401, 403 or 429 answer.
- **collect.london-fallback**: A UK source that still refuses Basket's requests MUST be able to send its requests out through the London home connection instead.
- **collect.records-run**: Every run of every source MUST record when it ran, how many Prices it got and, on failure, the answer that stopped it.

**Prices**

- **price.has-kind-and-source**: Every Price MUST record its kind (Shelf, Promo or Card), its source, the Store or Chain it applies to, and the date it was seen.
- **price.card-needs-card**: A Card price MUST be marked as needing that Chain's Loyalty card.
- **price.in-store-wins**: When a Store has a fresh In-store price for a Product, comparisons MUST use it instead of any Online price.
- **price.receipt-is-in-store**: A Price read from a Shopper's Receipt from the last 14 days MUST count as a fresh In-store price for that Store.
- **price.online-labelled**: An Online price shown to a Shopper MUST carry the label "online".
- **price.unit-price**: Basket MUST work out a unit price (per kg, per L or per piece) for every Price whose Product has a known size.
- **price.size-band**: Each Product type MUST have a size band, and comparisons MUST include only Products whose size falls inside it.
- **price.history-kept**: Basket MUST keep every Price it collects, not only the latest, so a Product's price history can be shown.
- **product.photo**: Basket MUST keep the photo address a Product's Source gives and show the photo next to the Product wherever it is listed, with a placeholder when there is none. Photos load from the Chain's own address; Basket makes no extra request to a Chain to get them.

**Product types**

- **type.seeded-from-government-list**: Basket's list of Product types MUST start from the 101 basic types in the Bulgarian government price file.
- **type.assigned-once**: Each new Product MUST be assigned to one Product type when it is first seen, and the assignment MUST be stored and reused.
- **type.new-type-allowed**: When no existing Product type fits a new Product, Basket MUST be able to add a new Product type.
- **type.shopper-corrects**: A Shopper MUST be able to move a Product to another Product type, and the correction MUST replace the stored assignment for everyone.
- **type.correction-sticks**: A corrected assignment MUST NOT be changed by a later automatic assignment.

**Freshness**

- **fresh.stale-after-limit**: A Price MUST be shown as stale, and left out of comparisons, once its source has had no good run for longer than that source's freshness limit.
- **fresh.alert-on-stop**: Viktor MUST get an alert on the day a source returns no prices or is stopped by a 401, 403 or 429.
- **fresh.source-status-visible**: A Shopper MUST be able to see each source's status and last good run.

### Key Entities

- **Country**: UK (GBP) or Bulgaria (EUR). Every Chain, Store and Price belongs to one.
- **Chain**: a retail brand, such as Tesco or Kaufland, with one or more sources.
- **Store**: one branch of a Chain. Bulgarian government prices are per Store; most online prices apply to the whole Chain.
- **Source**: one place Basket reads prices from (the government file, one Chain's website endpoint, one online shop, one leaflet), with its status, freshness limit and run history.
- **Product**: one Chain's item with its name, code, size and Product type.
- **Product type**: a kind of item with a size band, from Basket's own list.
- **Price**: one Product at one Store or Chain on one date, with kind, amount, unit price and source.
- **Run**: one attempt of one source on one day, with its result.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.uk-chains-covered**: On a normal day, at least 9 of the 11 UK Chains, Lidl among them, have Prices no older than 24 hours.
- **outcome.uk-staples-priced**: For the 50 Product types the London Shoppers buy most, at least 80% have a fresh Price from at least 3 UK Chains.
- **outcome.bg-file-every-day**: Every government file published while Basket runs is loaded and archived; none is missed.
- **outcome.types-mostly-right**: In a sample of 100 Products checked by hand, at least 90 sit in the right Product type before any correction.
- **outcome.no-stale-as-current**: No Price older than its source's freshness limit is ever used as current in a comparison.
- **outcome.stop-alert-same-day**: Viktor learns of a stopped source on the same day it stops.

## Assumptions

- Shoppers are invited people only; there is no public sign-up and no payment in this area.
- The London prototype is first; Bulgarian collection follows, and both share the same Product types.
- UK online prices are national. London Store-level prices exist only from Receipts.
- Viktor accepts the terms-of-service risk of reading UK Chains' website endpoints for a private prototype (ADR-0001). A legal check comes before UK prices reach anyone outside invited Shoppers.
- A source's freshness limit defaults to 2 days for daily sources and to the leaflet's end date for Prices that come only from a leaflet.
- Assigning Products to Product types uses Viktor's existing Claude access, so it adds no new spend while Basket stays invite-only.
- Travel cost, public sign-up and payments are out of scope.
