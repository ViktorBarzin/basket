# Feature Specification: Receipts and the Due list

**Feature Branch**: `002-receipts`

**Created**: 2026-12-21

**Status**: Draft

**Input**: User description: "A Shopper photographs each paper Receipt. Claude reads its lines, Basket matches each line to a Product and a Product type, and learns each Shopper's Rhythm per Product type per Country from the gaps between Purchases. The Due list shows what the Shopper needs again for the Country of their next Trip. Items with no comparable price are still tracked and priced from the Shopper's own Receipts. Data belongs to each Shopper, not to a household. Bulgarian and English. No notifications."

Capitalised terms (Shopper, Receipt, Receipt line, Purchase, Rhythm, Due list, Trip, Country, Store, Product, Product type) are defined in `GLOSSARY.md`. Prices and Product types come from `specs/001-prices/spec.md`.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Photograph a Receipt (Priority: P1)

A Shopper in London comes home from Tesco, opens Basket on their phone, photographs the Receipt and checks the lines Basket read: names, quantities, amounts, the Store and the date.

**Why this priority**: Every Rhythm and every Due list starts from Receipts. Without them Basket knows nothing about the Shopper.

**Independent Test**: Photograph 10 real Receipts from 3 Chains and compare each read line with the paper.

**Acceptance Scenarios**:

1. **Given** a clear photo of a Tesco Receipt, **When** the Shopper submits it, **Then** Basket shows the Store, date, total and every line with name, quantity and amount.
2. **Given** Basket read a line wrongly, **When** the Shopper edits it, **Then** the corrected line is saved and used from then on.
3. **Given** the lines Basket read do not add up to the Receipt's total, **When** the Shopper views the Receipt, **Then** Basket flags the difference for the Shopper to check.
4. **Given** the same Receipt is photographed twice, **When** the second photo is submitted, **Then** Basket recognises it as a duplicate and does not count its Purchases twice.

---

### User Story 2 - See what is due (Priority: P1)

Before a weekly shop, the Shopper opens the Due list for London and sees which Product types they usually need again by now, in the size they usually buy.

**Why this priority**: The Due list is the personal part of Basket and the input to the Split.

**Independent Test**: With at least 4 weeks of Receipts, open the Due list and check that items bought weekly appear and items bought once do not.

**Acceptance Scenarios**:

1. **Given** a Shopper bought milk every 6 to 8 days in London and last bought it 7 days ago, **When** they open the London Due list, **Then** milk is on it.
2. **Given** a Shopper bought a Product type only once, **When** they open the Due list, **Then** it is not on it, because one Purchase gives no Rhythm.
3. **Given** a Shopper adds or removes an item by hand, **When** they view the Due list again for the same Trip, **Then** their change is kept.

---

### User Story 3 - Keep each Country apart (Priority: P2)

A Shopper who lives part-time in London and Sofia sees only the Due list for the Country of their next Trip, and Purchases in one Country never move the Rhythm in the other.

**Why this priority**: Viktor shops in both cities. Mixed Rhythms would put Sofia milk on the list while he is in London.

**Independent Test**: Load 3 weeks of London Receipts and older Sofia Receipts for one Shopper, and check that the Sofia Due list ignores the London Purchases.

**Acceptance Scenarios**:

1. **Given** a Shopper spent 3 weeks in London, **When** they open the Sofia Due list, **Then** it is worked out from Sofia Purchases only.
2. **Given** a Shopper's latest Receipt is from a Sofia Store, **When** they open the Due list, **Then** it opens on Sofia, and they can switch to London.

---

### User Story 4 - Track items no one else prices (Priority: P3)

A Shopper buys things that no source prices, such as bakery bread from one Store. Basket still learns their Rhythm, shows them on the Due list, and shows the last price paid and where.

**Why this priority**: The Due list should match the real shop, not only the items Basket can compare.

**Independent Test**: Submit Receipts with an item no source prices, and check it appears on the Due list with its last paid price and Store.

**Acceptance Scenarios**:

1. **Given** a Receipt line matches no Product from any source, **When** the Shopper confirms it, **Then** it becomes a Purchase of a Product type, priced only from the Shopper's own Receipts.
2. **Given** such an item is due, **When** the Shopper views the Due list, **Then** it shows the last price paid and the Store, marked as not compared.

### Edge Cases

- The photo is blurred or cut off: Basket says which part it could not read and asks for a new photo, instead of guessing lines.
- The date on the photo reads as a day that does not exist, or as a day after today: Basket leaves the date empty, names it as unreadable, and the Shopper types it. Basket refuses a typed date after today, and does not confirm a Receipt dated after today.
- Basket cannot reach its reader, or cannot use the answer: the Shopper sees a plain message and a "Read again" button, never the technical error.
- A line is a discount or deposit, not an item (for example "Clubcard saving" or a bottle deposit): it changes the amount of the item it belongs to and is not a Purchase on its own.
- A line is a loose item sold by weight: quantity is the weight, and the unit price is per kg.
- A Receipt is from a Store Basket does not know yet: the Shopper picks or adds the Store before the Receipt is saved.
- A Receipt is in Bulgarian and the Shopper uses English: lines keep the shop's wording, and Product types show in the Shopper's language.
- A Shopper buys 2 packs at once: the next due date moves out to match the larger quantity.
- A Shopper stops buying something: it leaves the Due list after it is overdue by more than twice its usual gap.

## Requirements *(mandatory)*

### Functional Requirements

**Receipts**

- **receipt.photo-upload**: A Shopper MUST be able to submit a Receipt by taking or choosing a photo on their phone.
- **receipt.reads-lines**: Basket MUST read the Store, date, total and every line (name, quantity, amount) from the photo.
- **receipt.shopper-confirms**: A Shopper MUST be able to review, edit, add and delete lines before and after saving a Receipt.
- **receipt.total-check**: Basket MUST flag a Receipt whose lines do not add up to its total.
- **receipt.no-duplicates**: Basket MUST NOT count the Purchases of the same Receipt twice.
- **receipt.unreadable-said**: When part of a photo cannot be read, Basket MUST say so and MUST NOT invent lines.
- **receipt.keeps-photo**: Basket MUST keep each Receipt's photo, visible only to its Shopper.
- **receipt.discount-lines**: Discount, saving and deposit lines MUST adjust the amount of the item they belong to and MUST NOT become Purchases.

**Matching**

- **match.line-to-product**: Basket MUST match each Receipt line to a Product of that Store's Chain where one exists, using Store, date, amount and name.
- **match.line-to-type**: Every confirmed line MUST belong to one Product type, through its Product or directly when no Product matches.
- **match.shopper-corrects**: A Shopper MUST be able to change the Product or Product type a line is matched to.
- **match.receipt-price**: A matched line MUST add an In-store price for that Product at that Store on that date.

**Rhythm and Due list**

- **rhythm.per-shopper-per-country**: Basket MUST keep a separate Rhythm for each Shopper, Product type and Country.
- **rhythm.needs-two-purchases**: A Product type MUST have at least two Purchases in a Country before it has a Rhythm there.
- **rhythm.quantity-aware**: A Purchase of a larger quantity than usual MUST push the next due date out in proportion.
- **due.lists-due-types**: The Due list MUST show every Product type whose Rhythm says it is due on or before the Trip date, in the size the Shopper usually buys.
- **due.country-of-trip**: The Due list MUST cover one Country, defaulting to the Country of the Shopper's latest Receipt, and the Shopper MUST be able to switch it.
- **due.manual-edits-kept**: Items the Shopper adds to or removes from a Due list MUST stay that way for that Trip.
- **due.uncompared-items**: Due items with no price from any source MUST show the last price the Shopper paid and the Store, marked as not compared.
- **due.drops-abandoned**: A Product type overdue by more than twice its usual gap MUST leave the Due list until it is bought again.

**Shoppers**

- **shopper.own-data**: Receipts, Purchases, Rhythms and Due lists MUST belong to one Shopper, and no other Shopper MUST see them.
- **shopper.language**: Each Shopper MUST be able to use Basket in Bulgarian or English.
- **shopper.invite-only**: Only invited people MUST be able to sign in.
- **shopper.no-notifications**: Basket MUST NOT send notifications in this version.

### Key Entities

- **Shopper**: one invited person, with a language and their own data.
- **Receipt**: one checkout at one Store on one date, with a photo, total and lines.
- **Receipt line**: name, quantity, amount, and the matched Product or Product type.
- **Purchase**: a confirmed Receipt line counted for one Shopper, Product type and Country.
- **Rhythm**: the usual gap and usual size for one Shopper, Product type and Country.
- **Due list**: the Product types due for one Shopper's next Trip in one Country, with manual edits.
- **Trip**: one planned shop in one Country on one date.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.receipt-under-1min**: A Shopper can photograph a Receipt and confirm its lines in under 1 minute for a 20-line Receipt.
- **outcome.lines-read-right**: On 30 real Receipts from at least 4 Chains, at least 95% of lines have the right amount and at least 90% need no edit.
- **outcome.lines-matched**: At least 80% of Receipt lines are matched to the right Product type without a Shopper correction.
- **outcome.due-list-useful**: After 6 weeks of Receipts, at least 80% of the items a Shopper buys on a Trip were on that Trip's Due list.
- **outcome.no-false-due**: Fewer than 1 in 5 items on a Due list are removed by the Shopper as not needed.

## Assumptions

- Shoppers photograph paper Receipts; loyalty-app e-receipts and data exports are out of scope for this version.
- Reading Receipts uses Viktor's existing Claude access, so it adds no new spend while Basket stays invite-only.
- Bulgarian Receipt lines print short names and no product codes, so matching relies on Store, date, amount and name.
- The London prototype comes first; Sofia Shoppers join later with the same features.
- A Rhythm is the typical gap between Purchases; nothing more complex is needed to meet the outcomes above.
- Notifications, public sign-up and payments are out of scope.
