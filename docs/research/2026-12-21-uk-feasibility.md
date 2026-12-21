# Grocery price comparison: UK feasibility and subscription benchmarks

Researched 2026-12-21 from Sofia egress. Scope: UK data access, UK competitors, subscription price points anywhere, documented failures. Every fact carries a URL. "Via search index" means the claim comes from a search-engine summary of that page and I could not open the page itself.

## Requests that were refused

| URL | Result | Effect |
|---|---|---|
| questions-statements.parliament.uk (WQ 124940, 10 Apr 2026) | HTTP 403 | Answer text taken from search index only |
| tesco.com/shop/zone/general-terms-and-conditions | HTTP 403 | Tesco terms quoted via search index only |
| asda.com/terms/grocery | HTTP 403 | Asda terms quoted via search index only |
| grocerize.com.au product page | HTTP 403 | Grocerize price via search index only |
| devportal.tescolabs.com | DNS does not resolve | Portal is gone |
| web.archive.org | Tool cannot fetch | No archive fallback |
| play.google.com (WhichGrocer), ocado.com affiliate page | Empty body | Figures via search index only |

I stopped at the first 403 on each domain and did not retry. I read no supermarket product pages.

## 1. UK data access

### No grocery price open data scheme exists

- **Fuel is the precedent, groceries have nothing like it.** Fuel Finder is statutory under the Motor Fuel Price (Open Data) Regulations 2025. Every forecourt must report a price change within 30 minutes; the data is free to any recipient via API. Live 2 Feb 2026, CMA enforcement from 1 May 2026. [legislation.gov.uk EM](https://www.legislation.gov.uk/ukdsi/2025/9780348275308/pdfs/ukdsiem_9780348275308_en_001.pdf), [The Grocer](https://www.thegrocer.co.uk/news/fuel-finder-goes-live-as-forecourts-begin-mandatory-real-time-price-reporting/714863.article), [petrolprices.co.uk](https://www.petrolprices.co.uk/fuel-finder-enforcement-may-2026.php)
- **Government said no to more grocery rules in April 2026.** Written question 124940 (tabled 10 Apr 2026) asked about transparency for non-loyalty grocery prices. The answer pointed to the Price Marking Order and DMCC Act and said the Government "has no current plans to introduce further regulations". Via search index; the page returned 403. [parliament.uk](https://questions-statements.parliament.uk/written-questions/detail/2026-04-10/124940/)
- **CMA grocery work is about display, not data.** The 2023 unit pricing review led to the Price Marking (Amendment) Order 2024, in force 1 Oct 2025. [CMA unit pricing review](https://assets.publishing.service.gov.uk/media/64b80ab1ef5371000d7aeefa/CMA_Review_of_unit_pricing_in_the_groceries_sector.pdf)
- **ONS scanner data closes a door.** From Feb 2026 ONS uses retailer scanner data for about 50% of the grocery market, and under those agreements it can no longer publish the price quote microdata in its old form. [ONS](https://www.ons.gov.uk/economy/inflationandpriceindices/methodologies/introducinggroceryscannerdataintoconsumerpricestatistics)
- **Open sources are aggregates or samples.** Which? inflation tracker and Trolley Grocery Price Index: no download. Yappman weekly index: CC BY 4.0 but aggregates only (from 5 Oct 2026). Kaggle "Time Series UK Supermarket Data": scraped item rows, Apache 2.0, patchy. Open Food Facts Open Prices: crowdsourced. [dev.to roundup by Yappman, 19 Oct 2026](https://dev.to/yappman/where-to-get-uk-supermarket-price-data-free-and-paid-compared-h3p), [Open Prices](https://prices.openfoodfacts.org)
- **Paid data exists, aimed at brands.** Assosia sells price and promotion data (online and in-store) to suppliers and feeds The Grocer 33. No evidence it licenses to consumer apps. [Assosia dairy case](https://www.assosia.com/leading-dairy-company), [Grocer 33](https://www.assosia.com/what-is-the-grocer-33-and-how-does-it-work)

For contrast, mandated schemes elsewhere: Croatia since 15 May 2025 (daily machine-readable store price lists, automated collection allowed) [ESM](https://www.esmmagazine.com/retail/croatian-retailers-to-publish-daily-price-lists-287803), [cijene.dev](https://api.cijene.dev/v0/list); Australia's ACCC recommended in March 2025 that Coles and Woolworths give comparison tools a price API (recommendation 2), not yet law as far as I found [ACS](https://ia.acs.org.au/article/2025/supermarkets-should-publish-live-prices--accc.html); Bulgaria's KZP daily CSVs (homelab memory #18308).

### Retailer APIs: none public

| Retailer | Public product/price API | Evidence |
|---|---|---|
| Tesco | No. Tesco Labs portal stopped issuing API subscriptions; domain no longer resolves (checked today) | [Apify](https://apify.com/logiover/tesco-scraper), [parse.bot](https://parse.bot/marketplace/07b466cc-ad41-4625-8ee0-b278c24a8c18/tesco-com-api) |
| Sainsbury's | No. Site reads an internal JSON API behind Akamai | [Apify](https://apify.com/silentflow/sainsburys-scraper), [Datablist](https://www.datablist.com/how-to/scrape-sainsburys-products) |
| Asda | No. Cloudflare plus fingerprinting per a scraping vendor | [fooddatascrape](https://www.fooddatascrape.com/asda-groceries-website-data-scraping.php) |
| Morrisons, Waitrose, Ocado, Iceland, Co-op | None found in any search | absence of evidence only |
| Aldi | No API; also no online ordering since 18 Aug 2024 | [The Grocer](https://www.thegrocer.co.uk/news/aldi-calls-time-on-click-and-collect-online-shopping/694397.article) |
| Lidl | No API; competitors cover only its weekly offers or skip it | [MyGroceryPal listing](https://apps.apple.com/gb/app/mygrocerypal-compare-prices/id6745355970), [Superizon](https://www.appbrain.com/app/superizon-uk-supermarket-pri/com.superizon.supermarketcomparisonapp) |

### Terms on scraping

- **Tesco**: section 17 "Agent Terms" forbid agents to "systematically scrape Tesco Content" or "create or maintain a separate product, price, availability or customer dataset using Tesco Content". Via search index; page returned 403. [tesco.com terms](https://www.tesco.com/shop/zone/general-terms-and-conditions), [hproxy summary](https://hproxy.com/blog/proxies-for-tesco)
- **Asda**: grocery terms clause 2.1.4 says "access to the Site by commercial organisations... is strictly prohibited"; Asda Rewards terms ban bots, spiders and scrapers without consent. Via search index. [asda.com/terms/grocery](https://www.asda.com/terms/grocery), [asda.com/terms/rewards](https://www.asda.com/terms/rewards)
- **Sainsbury's and the rest**: I could not find the text.
- **Legal backdrop** a vendor lists: UK database right, Computer Misuse Act 1990, UK GDPR. [fooddatascrape](https://www.fooddatascrape.com/asda-groceries-website-data-scraping.php)

### Loyalty prices

- Tesco Clubcard Prices began Sep 2020; Sainsbury's, Waitrose, Morrisons, Co-op and Lidl followed. Asda, Iceland, M&S and Ocado had no loyalty pricing at the time. Loyalty-priced sales were over £5bn, about 22% of revenue at those chains (Nov 2023 to Jan 2024). 92% of ~50,000 loyalty promotions were genuine savings; 61 of 429 loyalty-priced products were cheaper at another chain. [CMA, 27 Nov 2024](https://www.gov.uk/government/publications/review-of-loyalty-pricing-in-the-groceries-sector/executive-summary)
- Which? ranks both ways: Nov 2026, Tesco £182.07 shelf vs £177.29 with Clubcard on an 83-item list. [Which?](https://www.which.co.uk/news/article/cheapest-supermarket-of-the-month-ag3nQ4J0v6ht)
- How apps handle it: MyGroceryPal factors Clubcard, Nectar, More and Co-op prices and names the card [App Store](https://apps.apple.com/gb/app/mygrocerypal-compare-prices/id6745355970); BasketScout shows them and lets the user switch off cards they do not hold [basketscout.co.uk](https://basketscout.co.uk/); Trolley's product page I read showed a Sainsbury's £2.75/£5.50 pair with no loyalty label [Trolley product](https://www.trolley.co.uk/product/pizza-express-classic-margherita/TWK959), and a rival review says Trolley has no loyalty toggle [Remy](https://www.remyapp.io/blog/the-best-grocery-price-comparison-apps-in-the-uk-ranked).

## 2. UK competitors

| Product | What it does | Data source | Business model | Basket split | Traction |
|---|---|---|---|---|---|
| [Trolley.co.uk](https://www.trolley.co.uk/about/) | Product-level comparison, 14+ stores, alerts, price history, list "Group By Store" | Not stated; in 2022 it could not pay "a licensing fee to use certain data" and crowdfunded £28,800 [MSE](https://www.moneysavingexpert.com/news/2022/06/supermarket-comparison-site-could-be-forced-to-close-down-due-to/) | Free; sponsors plus affiliate links via its own redirect ("Affiliates help keep Trolley.co.uk free") | Groups list by cheapest store per item; no basket total vs delivery | iOS 4.8 from ~17k ratings, last iOS update Aug 2023 [App Store](https://apps.apple.com/gb/app/trolley-co-uk/id1573111597); claims 500k/month, "3m+ families" |
| [BasketScout](https://basketscout.co.uk/) | Whole list across 10 stores incl. M&S, B&M | Not stated; prices re-checked daily | Free; footer links "Affiliate Programme", "Advertise", "Data & API" | Yes: cheapest single store and cheapest split side by side, warns about delivery minimums | Not stated |
| [MyGroceryPal](https://mygrocerypal.co.uk/) | 13 stores, loyalty-aware, swaps, alerts | Not stated; refreshed nightly | Ads; Pro £0.99/mo or £7.99/yr removes ads | Names cheapest store; exports basket grouped by cheapest store | iOS 4.9 from 28 ratings; solo developer [App Store](https://apps.apple.com/gb/app/mygrocerypal-compare-prices/id6745355970) |
| [PriceLens](https://pricelens.co.uk/budget) (DOBBA LTD) | Comparison plus receipt-based budgeting | Not stated | Freemium: Premium £2.79/mo or £27.99/yr, 14-day trial | Split basket is a Premium feature | Not stated |
| [Shopsplit](https://shopsplit.uk/) | List comparison, 220k+ products, order import | Not stated | Free to start, "optional Pro" (price not shown) | Yes: optimises across stores; Nov index says split saves 12% on 30 items | iOS Apr 2026, Android Jun 2026 |
| [PricePAL Compare](https://pricepalcompare.com/) | Grocery and fuel prices, barcode scan | Not stated | Premium from £1.99/mo, 7-day trial (via search index) | Unclear | Not stated |
| [Latest Deals](https://www.latestdeals.co.uk/supermarket-price-comparison) | Product comparison inside a deals app, 8 supermarkets | Not stated | Free; deals and vouchers community | No; launched without lists ("no shopping lists etc.") [news](https://www.latestdeals.co.uk/chat/news-supermarket-price-comparison-tool-coming-soon) | Not stated |
| [Superizon](https://www.appbrain.com/app/superizon-uk-supermarket-pri/com.superizon.supermarketcomparisonapp) | Product comparison, basket total | Not stated | Free with ads | Basket total only | ~12k Android installs, last update Aug 2024 |
| [Grofer](https://www.grofer.app/vs/trolley-co-uk) | Meal plan to a budget, prices the whole shop at 7 chains, fills online baskets | Not stated | Free | No; totals one plan per store | Not stated |
| [Which?](https://www.which.co.uk/reviews/supermarkets/article/supermarket-price-comparison-aPpYp9j1MFin) | Monthly cheapest-supermarket ranking, 8 chains, fixed list | "Independent data provider" | Membership publisher | No personal basket | Media reach |
| PriceSpy | No grocery coverage found | n/a | n/a | n/a | n/a |

Basket split is now common in the UK (BasketScout, MyGroceryPal, PriceLens, Shopsplit) and in the Netherlands, where at least four free apps split across 2 to 3 stores: [Allesupers](https://allesupers.nl/), [Supertje](https://supertje.nl/), [Lijssie](https://apps.apple.com/nl/app/lijssie-boodschappen-deals/id6743682430), [WinkelDuel](https://www.winkelduel.com/).

## 3. Subscription benchmarks and willingness to pay

| Product | Market | Paid tier | Price | Outcome evidence |
|---|---|---|---|---|
| MyGroceryPal Pro | UK | Ad removal, alert limits | £0.99/mo, £7.99/yr | 28 ratings [App Store](https://apps.apple.com/gb/app/mygrocerypal-compare-prices/id6745355970) |
| PriceLens Premium | UK | Split basket, unlimited alerts, AI | £2.79/mo, £27.99/yr | None public [pricing](https://pricelens.co.uk/budget) |
| PricePAL Premium | UK | Not detailed | from £1.99/mo | None public [site](https://pricepalcompare.com/) |
| WhichGrocer Premium | Australia | All stores, cheapest-store list, alerts | A$1.99/mo (via search index) | Site claims 5,000+ price checks a day [whichgrocer.com](https://www.whichgrocer.com/) |
| Grocerize Premium | Australia | Price history, deal rating, alerts | A$2.95/mo after 1-month trial (via search index) | Core comparison stays "free forever" [grocerize](https://www.grocerize.com.au/landing) |
| Grocery Dealz | US | More retailers | US$2.99/mo | None public [App Store](https://apps.apple.com/us/app/grocery-dealz-compare-prices/id6478849172) |
| GroceryChop Premium | US | Pre-loaded results | US$6.99/mo web | Core free [GroceryChop](https://grocerychop.com/blog/basket-alternatives) |
| Grocery Routes | US | One- vs two-store routing | US$4.99/mo | Six ratings by Aug 2026 [Startup Heist](https://www.startupheist.com/the-grocery-app-that-tells-you-to-stay-home-39-year/) |

- **Price band:** every paid tier I found sits at about £1 to £3 a month (US up to $7). Every one keeps the core comparison free.
- **No success story found.** I found no grocery comparison subscription anywhere with public subscriber numbers or revenue.
- **No direct willingness-to-pay study found.** The nearest: a Belgian online-grocery study citing earlier work where 25.3% would pay nothing for online grocery services [JTAER 2022](https://doi.org/10.3390/jtaer17010013). Startup Heist (Sep 2026) concludes "Grocery comparison apps went free and retained nobody" (opinion, partly paywalled).
- **What does pay in the category:** retailer and brand money. Flipp is free to users; retailers pay for flyer distribution and ads [Vizologi](https://vizologi.com/business-strategy-canvas/flipp-business-model-canvas/). Trolley uses sponsors and affiliate links. Grocery affiliate rates are small and new-customer only: Ocado 3% on the first shop, Tesco £0.50 to £6 per new customer on Awin (both via search index) [Ocado](https://www.ocado.com/content/ocado-affiliate-programme-39129), [Wealthy Affiliate](https://my.wealthyaffiliate.com/affiliate-programs/tesco-groceries).
- **Trust cost of commission:** a 2010 Which? survey (1,703 people) found users suspected comparison sites favoured high-commission products; satisfaction 46% [Grocery Gazette](https://www.grocerygazette.co.uk/2022/07/07/supermarket-comparison-site/).

## 4. Failures and pivots

| Company | Market | What happened | Stated or documented reason |
|---|---|---|---|
| mySupermarket | UK, 2006 to Mar 2020 | Raised £3m (2007) and $10m from WPP (2012); consumer site closed 1 Mar 2020; B2B arm (Insights, digital shelf data for brands) continued; CB Insights lists acquisition by One Technologies, Apr 2020 | "Shift our activity toward other business areas" [Wikipedia](https://en.wikipedia.org/wiki/MySupermarket), [MSE](https://www.moneysavingexpert.com/news/2020/02/mysupermarket-site-and-app-set-to-close-on-sun-1-mar/), [CB Insights](https://www.cbinsights.com/company/mysupermarket) |
| Trolley.co.uk | UK, 2022 | Near closure, crowdfunded £28,800 | Data licensing fee it could not afford [MSE](https://www.moneysavingexpert.com/news/2022/06/supermarket-comparison-site-could-be-forced-to-close-down-due-to/) |
| Basket | US, 2016 to ~2022 | ~$10m raised; 800k downloads claimed, later "a couple hundred to a couple thousand" monthly users; acquired by Fobi May 2022; users report it stopped working | Revenue was selling crowdsourced price data to manufacturers; CNN called the model "difficult to sustain" in 2016 [The Spoon](https://thespoon.tech/basket-is-like-waze-for-local-grocery-price-comparison/), [CNN](https://money.cnn.com/2016/09/06/technology/basket-shopping-app/) |
| Soysuper | Spain, 2013 to now | Consumer comparator kept; added B2B price monitoring (Soysuper Insights) | Founder: hard to move grocery shopping online [Soysuper blog](https://blog.soysuper.com/los-precios-en-los-supermercados-online-cierran-2025-con-una-subida-del-33/) |
| Frugl | Australia | Not in the AU App Store as of 2 Nov 2026 | No reason published [Discount Trolley](https://discounttrolley.app/blog/best-grocery-apps-australia-2026) |
| Superizon | UK | Last update Aug 2024, ~12k installs | Users cite stale prices [AppBrain](https://www.appbrain.com/app/superizon-uk-supermarket-pri/com.superizon.supermarketcomparisonapp) |

Repeated pattern: consumer comparison sites earn little, so survivors move to selling data to brands (mySupermarket, Basket, Soysuper) or depend on sponsors. In CEE, a GitHub research note finds tools lasted where a law required them, not where usage was high (third-party note, unreviewed) [cart-compare #3](https://github.com/exilonX/cart-compare/issues/3).

## What I did not verify

- Exact Tesco, Asda and Sainsbury's terms wording (pages 403 or not found).
- Trolley's current data source and loyalty handling beyond one product page.
- WhichGrocer, Grocerize, PricePAL and Ocado affiliate figures (search index only).
- Any subscriber count for any paid tier.
