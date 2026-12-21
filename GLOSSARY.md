# Basket

Basket learns what a **Shopper** buys from their **Receipts**, tells them what is due again, and shows which of their **Stores** sells each item cheapest. It works in Bulgaria and the UK.

## People and places

**Shopper**:
One person who signs in. Receipts, Stores, Loyalty cards and Rhythms belong to the Shopper, never to a group.
_Avoid_: User, household, account, customer

**Country**:
A market with its own currency and price sources, such as Bulgaria (EUR) or the UK (GBP). Every **Store**, **Price** and **Rhythm** belongs to one Country.
_Avoid_: Region, market, locale

**Chain**:
A retail brand that runs many **Stores**, such as Kaufland or Tesco.
_Avoid_: Retailer, supermarket, shop

**Store**:
One physical branch of a **Chain** at one address.
_Avoid_: Shop, branch, outlet, location

**My stores**:
The **Stores** a **Shopper** chose as the only places a **Split** may send them, per **Country**.
_Avoid_: Favourites, nearby stores

**Loyalty card**:
A **Chain**'s membership scheme that the **Shopper** holds, which unlocks its **Card price**.
_Avoid_: Clubcard (one Chain's brand), membership

## Products and prices

**Product type**:
A kind of item at a set size that any brand can fill, such as "fresh milk 3%, 1 L". Basket keeps its own list, seeded from the Bulgarian government's 101 basic types.
_Avoid_: Item, KZP category (a Category groups Product types)

**Category**:
A group of **Product types** that shoppers think of together, such as dairy or bakery. Each Product type sits in one Category.
_Avoid_: Department, aisle, section

**Product**:
One **Chain**'s sellable item, with its own name and code, assigned to one **Product type**.
_Avoid_: Item, SKU, article

**Price index**:
The total that one **Chain** charges for the same fixed set of **Product types**, so Chains can be ranked against each other per **Category**.
_Avoid_: Basket index, score

**Pinned brand**:
A **Shopper**'s choice that a **Product type** on their list must be filled by one brand, not by the cheapest brand.
_Avoid_: Exact match, preferred brand

**Price**:
What one **Product** costs at one **Store** on one day, as **Shelf price**, **Promo price** or **Card price**, with its source.
_Avoid_: Cost, rate

**In-store price**:
A **Price** seen at a **Store**: from the government price file or from a **Receipt**.
_Avoid_: Shelf price (that is one kind of Price)

**Online price**:
A **Price** read from a **Chain**'s online shop or a delivery app. Used only when no fresh **In-store price** exists, and labelled as online.
_Avoid_: Web price, scraped price

**Shelf price**:
The price for anyone, with no card and no promotion.

**Promo price**:
A temporary reduced price open to anyone.

**Card price**:
A reduced price open only to holders of the **Chain**'s **Loyalty card**.
_Avoid_: Member price, Clubcard Price, Nectar Price

## Buying history

**Receipt**:
The record of one checkout at one **Store**, entered by photographing the paper slip.
_Avoid_: Bill, invoice, ticket

**Receipt line**:
One row of a **Receipt**: a short name, quantity and amount, matched to a **Product** where possible.
_Avoid_: Item, entry

**Purchase**:
A **Receipt line** counted against its **Product type**, for one **Shopper** in one **Country**.
_Avoid_: Transaction, order

**Rhythm**:
How often a **Shopper** buys one **Product type** in one **Country**, taken from the gaps between their **Purchases**.
_Avoid_: Frequency, pattern, habit, consumption model

## Planning a shop

**Due list**:
The **Product types** whose **Rhythm** says the **Shopper** needs them again, for the **Country** of their next **Trip**.
_Avoid_: Shopping list, restock list, recommendations

**Trip**:
One shopping outing in one **Country**, visiting one or more of **My stores**.
_Avoid_: Visit, shop

**Split**:
The assignment of each **Due list** entry to one of **My stores**, using at most N Stores, chosen to minimise the total.
_Avoid_: Optimisation, plan, route

**Saving**:
How much cheaper a **Split** is than the cheapest single Store for the same list.
_Avoid_: Discount, benefit

**Minimum saving**:
The least extra **Saving** that justifies adding one more Store to a **Split**; a Shopper setting, default 5 in the Country's currency.
_Avoid_: Threshold
