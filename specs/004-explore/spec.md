# Feature Specification: Explore prices

**Feature Branch**: `004-explore`

**Created**: 2026-12-21

**Status**: Draft

**Input**: User description: "It should be easy to compare prices across products of different categories across sites. Slicing and dicing the data should be straightforward. It should be agent friendly."

Capitalised terms (Shopper, Country, Chain, Store, Category, Product type, Product, Price, Price index, Source) are defined in `GLOSSARY.md`. Prices come from `specs/001-prices/spec.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Compare Chains across Categories (Priority: P1)

A Shopper in London opens Explore and sees, for each Category, which Chain is cheapest on a like-for-like set of Product types: Aldi cheapest for dairy, Lidl for bakery, Tesco with a Clubcard for drinks.

**Why this priority**: It answers "where should I buy what" at a glance, before any receipts exist.

**Independent Test**: With one day of UK prices loaded, open Explore and check one Category's ranking against a hand-worked Price index.

**Acceptance Scenarios**:

1. **Given** UK prices for today, **When** a Shopper opens Explore for the UK, **Then** they see a grid of Categories by Chains, each cell the Chain's Price index for that Category, with the cheapest Chain per Category marked.
2. **Given** a Chain does not sell every Product type in a Category, **When** its Price index is shown, **Then** the cell shows how many of the Category's Product types it covers, and the ranking compares only Product types all ranked Chains share.
3. **Given** the Shopper holds a Clubcard, **When** they switch on "my cards", **Then** Tesco's cells use Card prices.

---

### User Story 2 - Slice and dice prices (Priority: P1)

A Shopper filters prices by any mix of Country, Chain, Store, Category, Product type, brand, price kind, source and date range, groups them by any of those, sorts by unit price, and shares or exports the view.

**Why this priority**: Viktor asked for slicing and dicing to be straightforward; every question about prices should be one view away.

**Independent Test**: Build a view "UK, dairy, promo prices, last 7 days, grouped by Chain, sorted by unit price", copy its link into a new tab, and get the same view; export it and get the same rows.

**Acceptance Scenarios**:

1. **Given** any filter and grouping, **When** the Shopper changes one, **Then** the table updates in under 1 second and the page link changes to describe the view.
2. **Given** a view link, **When** another Shopper opens it, **Then** they see the same view on their own data.
3. **Given** a view, **When** the Shopper exports it, **Then** they get the same rows as CSV.
4. **Given** a Product type, **When** the Shopper opens it, **Then** they see every Product across Chains ranked by unit price, and a chart of its price history per Chain.
5. **Given** a list of Products or Product types, **When** the Shopper scans it, **Then** each row shows a small photo, so they can find an item without reading every name.

---

### User Story 3 - An agent asks the same questions (Priority: P1)

An agent, such as Claude in a homelab session, asks Basket "cheapest 1 L milk at each London Chain this week" or "which Chain has the lowest dairy Price index" and gets a structured answer, without scraping Basket's pages.

**Why this priority**: Viktor wants Basket agent friendly, so agents can answer shopping questions and build on the data.

**Independent Test**: With an agent token, call the documented interface for a filtered, grouped query and compare its rows with the same view in the browser.

**Acceptance Scenarios**:

1. **Given** an agent with a token, **When** it reads Basket's machine-readable description, **Then** it learns every query, filter and field without reading the code.
2. **Given** the same filters and grouping as a browser view, **When** the agent queries, **Then** it gets the same rows as structured data.
3. **Given** an agent without a valid token, **When** it queries, **Then** it is refused.
4. **Given** an agent tool connection (MCP), **When** an agent lists its tools, **Then** it finds tools to search Products, query Prices, get Price indexes, and read the Shopper's Due list and Split.

### Edge Cases

- A filter matches no rows: the view says which filter emptied it.
- A Price is stale: it is shown greyed and labelled, and left out of Price indexes, as in `fresh.stale-after-limit`.
- A Chain's Prices are all stale: the Price index leaves the Chain out, and the grid names it with the day its Prices were last seen and a link to the Sources page.
- A Price's unit price is far off the rest of its Product type, most often from a misread pack size: it is marked suspect and left out of views unless the Shopper shows it (explore.suspect-prices).
- A view link names a Chain, Category, Product type, Source or Store that does not exist: the page names the key and the one it most likely meant, and never reads as "no Prices"; the API answers 400 `invalid_view`.
- Prices in two Countries are in the same view: they are never summed or ranked together; grouping by Country is forced.
- A Chain sells a Product type only in a size outside the size band: it does not count for that Product type.
- A very large view (all Prices for a year): the table pages and the export streams, so neither the browser nor an agent waits on one huge answer.

## Requirements *(mandatory)*

### Functional Requirements

**Categories and indexes**

- **category.every-type-has-one**: Every Product type MUST belong to exactly one Category, and Shoppers MUST be able to move a Product type to another Category.
- **index.per-chain-per-category**: Basket MUST work out a Price index for each Chain and Category per Country and day, from the cheapest fresh unit price of each Product type.
- **index.like-for-like**: A ranking of Chains MUST compare only Product types that every ranked Chain prices, and MUST show each Chain's coverage.
- **index.cards-toggle**: A Shopper MUST be able to see Price indexes with or without the Card prices of the cards they hold.

**Explore**

- **explore.filters**: A Shopper MUST be able to filter prices by Country, Chain, Store, Category, Product type, brand, price kind, source and date range, in any mix.
- **explore.group-and-sort**: A Shopper MUST be able to group by any of those fields, see count, min, median and max unit price per group, and sort by any column.
- **explore.pivot**: A Shopper MUST be able to lay any two fields out as rows and columns, with unit price in the cells.
- **explore.view-in-link**: Every Explore view MUST be fully described by its page link.
- **explore.export**: A Shopper MUST be able to export any view as CSV.
- **explore.product-type-page**: Each Product type MUST have a page listing its Products across Chains by unit price, with a price history chart per Chain.
- **explore.search**: A Shopper MUST be able to search Products and Product types by name in Bulgarian or English.
- **explore.photos**: Every list of Products or Product types (the home page, search results, the Product type page, and Explore's Prices and Groups by Product or Product type) MUST show a small photo per row: the Product's own photo, or for a Product type the photo of its cheapest fresh Product.
- **explore.no-cross-country-sums**: Basket MUST NOT sum, average or rank prices across Countries.
- **explore.suspect-prices**: Basket MUST mark a Price as suspect when its unit price is more than 10 times above or below the median unit price of its Product type in its Country, MUST leave suspect Prices out of Explore views and their counts, min, median and max by default, and MUST let a Shopper show them or list only them.

**Agents**

- **agent.same-queries**: Every Explore query MUST be available to agents with the same filters, grouping and fields, returning structured rows.
- **agent.self-describing**: Basket MUST publish a machine-readable description of every agent query, its parameters and its fields.
- **agent.tools**: Basket MUST offer an agent tool connection (MCP) with tools to search Products, query Prices, get Price indexes, and read a Shopper's Due list and Split.
- **agent.token-required**: Agent access MUST need a token issued through Basket's sign-in, and MUST see only what its Shopper may see.
- **agent.read-only-sql**: Basket MUST provide documented read-only database views of Prices, Products, Product types, Categories, Chains, Stores and Sources for agents that query the database directly.
- **agent.guide**: Basket MUST publish a short guide for agents that lists the queries, tools and views, with one worked example each.

### Key Entities

- **Category**: a named group of Product types.
- **Price index**: one Chain, Category, Country and day, with its total, its coverage and its rank.
- **View**: a set of filters, grouping, pivot and sort, described by a link.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.any-question-one-view**: Each of 10 set questions (such as "cheapest Chain for dairy in London this week") can be answered from one Explore view in under 30 seconds by a first-time user.
- **outcome.explore-fast**: Changing a filter on a view of up to 100,000 Prices shows the result in under 1 second.
- **outcome.agent-answers-cold**: A fresh agent with only a token and Basket's address answers the same 10 questions correctly, using only Basket's published description and tools.
- **outcome.agent-matches-ui**: For every one of the 10 questions, the agent's rows equal the browser view's rows.

## Assumptions

- Explore shows only Basket's collected Prices and the Shopper's own Receipts; no third-party data is added.
- Agents use tokens from the app's existing sign-in (an Authentik service account in the app's agents group).
- Views are read-only; changing a Category is the only write in this area.
- Public sharing of views is out of scope while Basket is invite-only.
