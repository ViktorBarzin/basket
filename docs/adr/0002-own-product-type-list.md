# Basket keeps its own list of Product types, and Claude assigns Products to them

A Split compares the same kind of item across Chains, but Chains share no codes: the big Bulgarian Chains report their own internal codes, not barcodes, and UK Chains have no common list at all. Basket keeps one list of Product types across Countries, seeded from the 101 basic types in the Bulgarian government price file. Claude assigns each new Product or Receipt line to a Product type once, the answer is stored, and a Shopper's correction replaces it. Comparison uses unit price within a size band, so a 1.5 L bottle competes with a 1 L one.

## Considered options

- **Fuzzy name matching.** Free at any scale, but weak on Latin versus Cyrillic spellings and on abbreviated receipt names.
- **Exact Products only.** Accurate, but finds few matches between Chains and loses the saving from buying the cheapest brand.
- **The government's 101 types as the whole list.** Most of a real basket falls outside them; Kaufland reports 2,482 Products to the government file and sells more than 10,000.
