# Feature Specification: The Split

**Feature Branch**: `003-split`

**Created**: 2026-12-21

**Status**: Draft

**Input**: User description: "A Shopper picks their own Stores and Loyalty cards per Country. For a Due list, Basket assigns each item to one of My stores, using at most N Stores (default 2), to minimise the total, and adds a Store only when it saves at least the Minimum saving (default 5 in the Country's currency). It shows the Saving against the cheapest single Store. Any brand fills a Product type by default; a Shopper can pin a brand. Card prices count only where the Shopper holds the card. No travel cost."

Capitalised terms (Shopper, My stores, Loyalty card, Due list, Trip, Split, Saving, Minimum saving, Pinned brand, Product type, Price, Card price) are defined in `GLOSSARY.md`. Prices come from `specs/001-prices/spec.md`; the Due list comes from `specs/002-receipts/spec.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Split a list across my stores (Priority: P1)

A Shopper in London has picked Tesco, Aldi and Sainsbury's near home. Before a shop, they see their Due list split across at most 2 of those Stores, with a Store for each item, the total at each Store, and the Saving against the cheapest single Store.

**Why this priority**: The Split is what no Bulgarian competitor offers, and it is the reason to open Basket before a shop.

**Independent Test**: Build a list of 15 Product types with known prices, and check the Split against a hand-worked answer.

**Acceptance Scenarios**:

1. **Given** a list and 3 of My stores, with N = 2, **When** the Shopper opens the Split, **Then** each item has one Store, at most 2 Stores are used, and the total is the lowest possible under those rules.
2. **Given** the Split, **When** the Shopper views it, **Then** they see the total per Store, the Split total, the cheapest single Store and its total, and the Saving.
3. **Given** adding a second Store would save 3.20 GBP and the Minimum saving is 5 GBP, **When** Basket builds the Split, **Then** it uses one Store and says that a second Store would save 3.20 GBP.
4. **Given** only Tesco of My stores prices mature cheddar, the Split uses one Aldi Store, and adding Tesco saves less than the Minimum saving on the other items, **When** Basket builds the Split, **Then** it says that Tesco would price 1 more item and what that item costs there, and lists the cheddar as unpriced, only at Tesco.

---

### User Story 2 - Pick my stores and cards (Priority: P1)

A Shopper chooses the Stores they are willing to visit in each Country and the Loyalty cards they hold.

**Why this priority**: The Split uses only these Stores, and Card prices count only with the card.

**Independent Test**: Pick Stores and cards, and check that the Split uses only those Stores and only the Card prices of held cards.

**Acceptance Scenarios**:

1. **Given** a Shopper holds a Tesco Clubcard, **When** the Split prices a Tesco item with a Card price, **Then** it uses the Card price.
2. **Given** a Shopper holds no Nectar card, **When** the Split prices a Sainsbury's item, **Then** it uses the Shelf or Promo price and ignores the Nectar price.
3. **Given** a Shopper has My stores in London and Sofia, **When** they split a London Due list, **Then** only London Stores are used.

---

### User Story 3 - Pin a brand (Priority: P2)

A Shopper who only drinks one brand of coffee pins it, so the Split never swaps it for a cheaper brand.

**Why this priority**: The cheapest brand is the default saving, but some choices are not negotiable.

**Independent Test**: Pin a brand on one Product type, and check the Split prices only that brand for it.

**Acceptance Scenarios**:

1. **Given** a Pinned brand on "ground coffee, 227 g", **When** the Split runs, **Then** that item is priced only from Products of that brand.
2. **Given** no Store in My stores sells the Pinned brand, **When** the Split runs, **Then** the item is shown as unavailable in My stores, not silently replaced.

### Edge Cases

- No Store in My stores has a fresh price for an item: the item is listed as unpriced and left out of the totals and the Saving, with the reason.
- Two Stores offer the same lowest price: the item goes to a Store already in the Split, so fewer Stores are used.
- A Store would only take items that another Store in the Split prices the same: it is left out, and the Split uses fewer Stores.
- An item is priced only at a Store of My stores that the Split does not use: it is listed as unpriced, naming that Store.
- A Store that the Minimum saving keeps out is the only one that prices some items: the Split names how many items it would add and what they cost there, apart from what it would save on the rest. The Shopper can lower the Minimum saving to let it in.
- Only one of My stores exists in that Country: the Split is that Store, and no Saving is shown.
- A Price is an Online price: it can be used, and the item shows the label "online".
- A Promo price ends before the Trip date: it is not used for that Trip.
- The cheapest Product for a type is a bigger pack inside the size band: the item total uses the pack the Shopper would buy, and the Split shows its size.

## Requirements *(mandatory)*

### Functional Requirements

**Setup**

- **stores.pick-per-country**: A Shopper MUST be able to choose My stores in each Country from the Stores Basket knows.
- **stores.loyalty-cards**: A Shopper MUST be able to record which Chains' Loyalty cards they hold.
- **split.max-stores-setting**: A Shopper MUST be able to set N, the most Stores a Split may use, defaulting to 2.
- **split.min-saving-setting**: A Shopper MUST be able to set the Minimum saving per Country, defaulting to 5 in that Country's currency.

**Split**

- **split.only-my-stores**: A Split MUST use only My stores in the Country of the Trip.
- **split.at-most-n**: A Split MUST use at most N Stores.
- **split.lowest-total**: Within those limits, a Split MUST give the lowest total for the items it can price.
- **split.min-saving-gate**: A Split MUST add a further Store only when doing so lowers the total by at least the Minimum saving. The total compared is over the items the Split already prices, so a Store that only prices extra items does not pass the gate on those items.
- **split.reports-skipped-saving**: When the Minimum saving keeps a Store out, the Split MUST say how much that Store would have saved.
- **split.reports-skipped-items**: When the Minimum saving keeps out a Store that would price items no Store in the Split prices, the Split MUST say how many items that Store would add and what they cost there, apart from the saving.
- **split.any-brand-default**: Without a Pinned brand, each item MUST be priced by the cheapest Product of its Product type at each Store, by unit price within the size band.
- **split.pinned-brand**: With a Pinned brand, an item MUST be priced only from Products of that brand.
- **split.card-price-if-held**: A Card price MUST be used only when the Shopper holds that Chain's Loyalty card.
- **split.fresh-prices-only**: A Split MUST use only Prices that are fresh and valid on the Trip date.
- **split.fewer-stores-on-tie**: When Stores tie on an item, the Split MUST prefer a Store it already uses.

**Results**

- **split.shows-saving**: A Split MUST show the total per Store, the Split total, the cheapest single Store with its total, and the Saving.
- **split.shows-sources**: Each item in a Split MUST show its price kind and mark Online prices as "online".
- **split.unpriced-listed**: Items with no usable price MUST be listed apart, with the reason, and left out of the totals.

### Key Entities

- **My stores**: the Stores one Shopper will visit, per Country.
- **Loyalty card**: a Chain whose card the Shopper holds.
- **Pinned brand**: a Product type and brand that a Shopper fixed.
- **Split**: for one Trip, each item's Store and price, the totals, and the Saving.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.split-is-optimal**: On 20 test lists with hand-worked answers, every Split total equals the lowest total possible under its rules.
- **outcome.split-instant**: A Split of a 40-item list appears in under 2 seconds.
- **outcome.saving-real**: Over 4 weeks in London, the Saving shown matches what Receipts show was saved, within 10%.
- **outcome.split-used**: London Shoppers open the Split before at least 3 of every 4 weekly shops during the prototype.

## Assumptions

- Travel time and travel cost are not part of the Split.
- UK online prices are national, so a London Split compares Chains, refined by Store-level prices from Receipts where they exist.
- The default N is 2 and the default Minimum saving is 5 GBP or 5 EUR.
- The Split serves invited Shoppers only; public sign-up and payments are out of scope.
