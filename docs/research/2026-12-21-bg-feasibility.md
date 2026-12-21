# Grocery price comparison in Bulgaria: feasibility facts

Researched 2026-12-21 from the devvm (Sofia egress). Every claim has a source URL. "Measured" means I downloaded the file and counted it myself; the measured file is the КЗП open-data archive for **2026-12-20** (`kolkostruva.bg/opendata_files/2026-12-20.zip`, 20.8 MB zipped, 180 MB unzipped, 61 CSV files).

## Top facts

| Question | Answer |
|---|---|
| Legal basis today | чл. 68п ЗЗП (Consumer Protection Act), ДВ бр. 58 of 26.06.2026 |
| Sunset | **Applies until 9 August 2027** (§ 5 of the amending law). No extension bill found. |
| Who must publish | Retailers of food, drinks, tobacco, non-food goods, medicines with prior-year turnover above **€25M**. Smaller ones may join voluntarily. |
| What products | **Only the КЗП "large consumer basket": 101 fixed category codes.** Not the full assortment. Measured: 243 to 2,944 distinct products per chain. |
| EAN/barcode | **No.** The product code is the retailer's internal code by rule. None of the big chains send EANs. Cross-chain matching needs name matching. |
| Store level | Yes. One row per product per store, with EKATTE settlement code. |
| Licence | КЗП site terms: content "може да се използва свободно", attribution required. No separate open-data licence on kolkostruva.bg. |
| Strongest competitor | **Savly** (savly.app): free app, 10K+ Android installs, KZP data plus brochures plus crowd data, cheapest-store-for-basket feature. **nasmetka.eu** already sells a paid tier (€24/year). |

## 1. Legal basis

### Two regimes so far

| Period | Law | Threshold | Source |
|---|---|---|---|
| 30.09.2025 to 08.08.2026 | чл. 55б ЗВЕРБ (Euro Introduction Act) | turnover > BGN 10M | [kzp.bg news 350](https://kzp.bg/bg/novini/350) |
| 09.08.2026 to 09.08.2027 | чл. 68п ЗЗП | turnover > €25M | [ДВ бр. 58/2026](https://dv.parliament.bg/DVWeb/showMaterialDV.jsp?idMat=244128) |

- Portal publication started on **30 September 2025**; chains tested from 9 to 25 September 2025 ([kzp.bg/bg/novini/350](https://kzp.bg/bg/novini/350)).
- The ЗЗП amendment was adopted 11.06.2026 and published in ДВ бр. 58 on 26.06.2026. § 5: "Този закон влиза в сила от 9 август 2026 г. и се прилага до 9 август 2027 г." ([dv.parliament.bg](https://dv.parliament.bg/DVWeb/showMaterialDV.jsp?idMat=244128)).
- The КЗП retailer instructions repeat it: "Изискването ... се прилага от 9 август 2026 г. до 9 август 2027 г." ([Указания по чл. 68п, kzp.bg](https://kzp.bg/upload/207768/%D0%A3%D0%BA%D0%B0%D0%B7%D0%B0%D0%BD%D0%B8%D1%8F%20%D0%B7%D0%B0%20%D1%82%D1%8A%D1%80%D0%B3%D0%BE%D0%B2%D1%86%D0%B8%20%D0%BF%D0%BE%20%D1%87%D0%BB.%2068%D0%BF%20%D0%97%D0%97%D0%9F.pdf)).

### What чл. 68п requires

- ал. 1: publish daily **by 07:00** on the retailer's own website, "в машинночетим формат", the prices of the large-basket goods set by КЗП.
- ал. 2: send the same data to КЗП **by 08:00**.
- ал. 3: per store, where stores differ. The КЗП instructions go further: one row per product per store **even when prices are equal**.
- ал. 4: КЗП runs a public portal and publishes the data daily.
- ал. 5 and 6: the portal also shows wholesale prices and an indicative "справедлива стойност" (fair value).
- ал. 7: retailers under €25M may publish voluntarily.
- Sanction for missing or wrong data (чл. 210д): €5,000 to €50,000.

Source: [ДВ бр. 58/2026](https://dv.parliament.bg/DVWeb/showMaterialDV.jsp?idMat=244128).

### Effect of the higher threshold

Reporting chains fell from about 211 a day in August 2026 to 66 by early November 2026 ([novini.bg, 16.11.2026](https://novini.bg/article/2026111611423234467)). The 2026-12-20 archive has 61 files.

### Sunset and lobbying

- No bill to extend чл. 68п past 9.08.2027 turned up in searches on 2026-12-21. A strategy.bg consultation comment also notes the duties lapse after that date ([strategy.bg consultation 12597](https://strategy.bg/bg/public-consultations/12597)).
- The consumer group "Активни потребители" asked on 16.11.2026 that the duty "да не изтича на 9.08.2027 г.", that the threshold drop back to about €5M, and that the whole kolkostruva.bg archive become open data ([novini.bg](https://novini.bg/article/2026111611423234467)). This group runs the competitor nasmetka.eu (section 4).

### Product scope: 101 fixed categories

The basket is a fixed list of 101 category codes ([КЗП list under чл. 68п](https://kzp.bg/upload/208251/%D0%A1%D0%BF%D0%B8%D1%81%D1%8A%D0%BA%20%D0%BD%D0%B0%20%D1%81%D1%82%D0%BE%D0%BA%D0%B8%20%D0%BE%D1%82%20%D0%B3%D0%BE%D0%BB%D1%8F%D0%BC%D0%B0%D1%82%D0%B0%20%D0%BF%D0%BE%D1%82%D1%80%D0%B5%D0%B1%D0%B8%D1%82%D0%B5%D0%BB%D1%81%D0%BA%D0%B0%20%D0%BA%D0%BE%D1%88%D0%BD%D0%B8%D1%86%D0%B0%20%D1%81%D1%8A%D0%B3%D0%BB.%20%D1%87%D0%BB.%2068%D0%BF%2C%20%D0%B0%D0%BB.%201%20%D0%B8%20%D0%B0%D0%BB.%202%20%D0%BE%D1%82%20%D0%97%D0%97%D0%9F.pdf); names read from [kolkostruva.bg/compare?city=68134](https://kolkostruva.bg/compare?city=68134)). A category fixes both product type and pack size:

| Codes | Group | Examples |
|---|---|---|
| 1-5, 35-37, 40-41, 66-68 | bread, flour, pasta, rice, biscuits | "Бял хляб от 500 г до 1 кг", "Брашно тип 500 1 кг" |
| 6-14, 31-32 | dairy, eggs | "Прясно мляко от 2% до 3,6% 1 л", eggs M and L |
| 12, 42-43 | fats | butter 125-250 g, sunflower oil 1 l, olive oil 1 l |
| 15-28 | meat, sausages | chicken, pork cuts, minced meat, frankfurters |
| 29-30 | fish | frozen and chilled |
| 33-34, 46-49, 54-62 | vegetables, pulses, tins | potatoes, tomatoes, lyutenitsa |
| 50-53 | fruit | lemons, oranges, bananas, apples |
| 38, 39, 44-45, 63-65, 69 | sugar, salt, vinegar, baby food, chocolate | |
| 70-78 | coffee, tea, water, beer, wine, rakia, tobacco | |
| 79-85 | household and hygiene | dish soap, toothpaste, shampoo, toilet paper |
| 86-101 | medicines by ATC group | analgesics N02, antihistamines R06 |

Every brand in a category counts, so 101 categories still give hundreds to thousands of products per chain. Anything outside the list (soft drinks other than water, cereals, frozen meals, pet food, cleaning products other than dish soap, most snacks) is **not** in the data.

### Data rules that matter for a product (from the КЗП instructions)

Source: [Указания по чл. 68п ЗЗП](https://kzp.bg/upload/207768/%D0%A3%D0%BA%D0%B0%D0%B7%D0%B0%D0%BD%D0%B8%D1%8F%20%D0%B7%D0%B0%20%D1%82%D1%8A%D1%80%D0%B3%D0%BE%D0%B2%D1%86%D0%B8%20%D0%BF%D0%BE%20%D1%87%D0%BB.%2068%D0%BF%20%D0%97%D0%97%D0%9F.pdf).

- Format: UTF-8 CSV, 7 fixed columns: `Населено място` (5-digit EKATTE), `Търговски обект` (free text), `Наименование на продукта` (free text, should include brand and size), `Код на продукта`, `Категория` (1-101), `Цена на дребно`, `Цена в промоция`.
- Product code: "уникален идентификатор (код) на продукта **по номенклатура на търговеца**", up to 32 characters. **No EAN is required.**
- Promo price must include loyalty-card discounts ("отстъпка с карта"), and multi-buy offers become a unit price ("2 броя за 5 лв" becomes 2.50).
- Store identity is the full store-name string. A rename creates a new store.
- One file per chain per day; no corrections the same day.
- КЗП says the category list is available from a public JSON endpoint without authentication; the endpoint URL is not printed in the PDF.

### Licence and reuse

- КЗП site terms: "Съдържанието на сайта на Комисията за защита на потребителите може да се използва свободно ... изисква единствено цитиране" ([kzp.bg/bg/terms](https://kzp.bg/bg/terms)). kolkostruva.bg links to these terms in its footer. There is no open-data licence (CC or similar) on the archive itself.
- No terms were found on the chains' own price pages. The data is a legal disclosure, but I did not find a statement on commercial reuse from any chain.

## 2. kolkostruva.bg

- Operator: КЗП; footer credits "Информационно обслужване АД" ([kolkostruva.bg](https://kolkostruva.bg/compare)).
- What it shows: pick a settlement (261 listed), then one of the 101 categories, then a ranking of chains by the **cheapest product in that category** today and yesterday; click a chain to see each store. Example for Sofia, category 6 (fresh milk), 2026-12-21: КОМЕ СВА €0.79, Минимарт €1.01, Фантастико €1.05 ... Lidl €1.22 ([kolkostruva.bg/compare?city=68134&set=6](https://kolkostruva.bg/compare?city=68134&set=6)). It does not compare the same branded product, and has no basket.
- Open data: **[kolkostruva.bg/opendata](https://kolkostruva.bg/opendata)** lists one ZIP per day with every chain's CSV, as `/opendata_files/YYYY-MM-DD.zip`. Only the last 14 days are linked. No login, Cloudflare-cached, `last-modified` 22:01 the same day.
- No documented public API for reading. The site is server-rendered HTML.
- How data arrives: chains POST the CSV as `multipart/form-data` to a КЗП REST API with a bearer token, or upload in a web CMS ([КЗП instructions](https://kzp.bg/upload/207768/%D0%A3%D0%BA%D0%B0%D0%B7%D0%B0%D0%BD%D0%B8%D1%8F%20%D0%B7%D0%B0%20%D1%82%D1%8A%D1%80%D0%B3%D0%BE%D0%B2%D1%86%D0%B8%20%D0%BF%D0%BE%20%D1%87%D0%BB.%2068%D0%BF%20%D0%97%D0%97%D0%9F.pdf)).
- КЗП also has a mobile app for complaints, linked from the portal ([App Store](https://apps.apple.com/bg/app/%D0%BA%D0%B7%D0%BF/id6740194033)).

## 3. Chains and their data

Counts measured from the 2026-12-20 КЗП archive. "Products" = distinct product codes nationally. "EAN" = do the codes look like valid EAN-13 or EAN-8 with a correct check digit.

| Chain (file) | Own-site file | Format | Size | Stores (Sofia) | Products | Code type | EAN |
|---|---|---|---|---|---|---|---|
| Kaufland | [kaufland.bg/.../spravki-zverb.html](https://www.kaufland.bg/moyat-kaufland/uslugi/spravki-zverb.html) links `KZP_131129282_YYYYMMDD.csv` | CSV, unquoted, promo `0` = none | 25.2 MB | 71 (21) | 2,482 | 8-digit internal, e.g. `00010195` | No (10% pass the EAN-8 check, which is chance) |
| Lidl | [lidl.bg ExportFirstList.xlsx](https://www.lidl.bg/explore/assets/webPriceData/bg/ExportFirstList.xlsx), linked from the homepage | XLSX, 119,052 rows | 7.9 MB | 149 (43) | 798 | 7-digit internal, e.g. `7201323` | No |
| Billa | not located on billa.bg | KZP CSV only | 27.3 MB | 178 (56) | 1,485 | 8-digit or `AB######` internal | No |
| Fantastico | [fantastico.csv](https://www.fantastico.bg/files/kzp/fantastico.csv) (`?d=YYYY-MM-DD`) | CSV | 9.7 MB | 42 (37) | 2,219 | 6-digit internal | No |
| Fantastico (ДАР Г.Н.) | [dar.csv](https://www.fantastico.bg/files/kzp/dar.csv) | CSV | 0.8 MB | 6 | 1,318 | shares Fantastico codes | No |
| Магазини ДАР (Никон НК) | [magazinidar.com/kzp/](https://www.magazinidar.com/kzp/) | HTML table, 16,188 rows; adds brand, net qty, promo from/to, previous price | 7.5 MB | 20 (20) | 1,357 | 6-digit internal | No |
| T Market | [tmarket.bg/page/ceni-za-denya](https://tmarket.bg/page/ceni-za-denya) embeds a cloudcart viewer | download URL gave **HTTP 403**, not retried | 3.1 MB (KZP) | 130 (30) | 701 | 6-7 digit internal | No |
| Metro | not located; metro.bg returned **403** to curl | KZP CSV only | 3.5 MB | 11 (2) | 1,868 | 12-digit internal, e.g. `335692001001` | No |
| CBA (Бурлекс, ЦБА ЕАД) | not located on cba.bg homepage | KZP CSV only | 7.4 MB | 47 (2) | 1,518 | 3-6 digit internal | No |
| КОМЕ СВА (CBA franchise in Sofia) | not checked | KZP CSV only | 2.6 MB | 37 (20) | 952 | internal | No |
| Минимарт | not checked | KZP CSV only | 15.8 MB | 374 (203) | 530 | 9-digit internal | No |
| eBag | not checked | KZP CSV only | 0.2 MB | 1 online | 863 | 6-digit internal | No |
| Pakodi | **no file** in the 2026-12-20 archive | | | | | | |
| Жанет, Супермаркет 24-7, Браво | | KZP CSV | 0.1-1.6 MB | 1-5 | 978-2,215 | mixed | **Yes, mostly EAN-13** (550, 1,245, 802 codes) |

Other chains in the archive: dm, Lilly Drogerie, Douglas (drugstores); Пацони, Аванти, BulMag, Богат Беден, HIT-MAX, Абсолют+, KAM, Вилтон, Болеро, Триста, Макс, Микрите, Братя Неделеви, РТ Маркет, Лекси, Жизел, Вирея, Кулчеви, Биляна; pharmacies; travel retail (Лагардер, Дюфри, Travel FREE); DIY (Mr.Bricolage, Jumbo). eMAG sent one row.

Sample heads fetched to confirm columns:

```
Kaufland (own site, 2026-12-21):
Населено място,Търговски обект,Наименование на продукта,Код на продукта,Категория,Цена на дребно,Цена в промоция
68134,"Кауфланд София-Младост -  rp.София,ул. Филип Аврамов 3",Народен Салам Телешки 750 гр SB,00010195,27,5.19,0

Lidl (own site XLSX):
Код | Търговски обект | Наименование на продукта | Код на продукта | Категория | Цена | Цена в промоция
68134 | 198 - София/ул. Алабин 35 | Свински бут без кост, цяло парче | 5724794 | 19 | 3.35 |

DAR (own site HTML):
ОБЕКТ | НАИМЕНОВАНИЕ НА ПРОДУКТ | МАРКА | НЕТНО КОЛ. | ЦЕНА | КАТЕГОРИЯ | НАМАЛЕНА ЦЕНА | ОТ | ДО | ПРЕДИШНА ЦЕНА | ПРОЦ. НАМАЛ.
```

### Price variation inside a chain

| Chain | Codes with more than one regular price across stores |
|---|---|
| Lidl, T Market, ДАР | 0 |
| Kaufland, Metro | 2 |
| Fantastico | 8 |
| CBA | 80 |
| Billa | 280 of 1,485 |

Most chains price nationally. Billa is the exception.

### Matching the same product across chains

There is no shared key. The same item, Vereya fresh milk 3% 1 l, in Sofia on 2026-12-20:

| Chain | Name in file | Code | Regular | Promo |
|---|---|---|---|---|
| Fantastico | `МЛЯКО ПРЯСНО ВЕРЕЯ 3% 1 Л` | 002036 | 1.78 | 1.39 |
| Metro | `1Л ПРЯСНО МЛЯКО ВЕРЕЯ 3%` | 335692001001 | 1.73 | 1.33 |
| Минимарт | `Прясно Мляко Верея 3%, 1 Л.` | 900001707 | 1.49 | |
| T Market | `Прясно мляко ВЕРЕЯ 3% 1л` | 395003 | 1.56 | |
| Billa | `ПРЯСНО МЛЯКО 3% ВЕРЕЯ 1Л` | 38107134 | 1.73 | |
| Kaufland | `Верея Прясно мляко 3% 1л` | 00400228 | 1.73 | |
| Lidl | `Vereya Прясно мляко 3%` | 7201323 | 1.73 | |
| ДАР | `МЛЯКО ПРЯСНО ВЕРЕЯ 3% 1Л` | 013921 | 1.73 | |

What this shows:
- Brand appears in Cyrillic or Latin ("ВЕРЕЯ" vs "Vereya"), word order differs, pack size is sometimes missing (Lidl).
- The category code narrows candidates to one product type and size band, which helps.
- Matching needs normalisation (case, transliteration, units) plus a fuzzy score, and some manual review. It is workable for a few thousand basket products; it is not a join.

Data-quality quirks seen: Kaufland uses `0` for "no promo"; some chains send `0.00` in the promo column; Макс sends `3.570000`; Макс reuses one code for two different names; Billa prefixes names with numbers (`001 РЕТРО КРЕНВИРШ ...`); quote styles differ by chain.

## 4. Existing competitors

| Name | URL | What it does | Data source | Model | Traction evidence |
|---|---|---|---|---|---|
| **Savly** | [savly.app](https://savly.app/about.php) | Same product across chains, health score 1-10, barcode scan, brochures of 16 chains, price alerts, shopping lists with "най-евтиният магазин за цялата кошница" | KZP data, brochures, user photos | Free, no required sign-up | Android **10K+ installs** ([Play](https://play.google.com/store/apps/details?id=app.savly)); iOS 2 ratings ([App Store](https://apps.apple.com/bg/app/id6792732422)); developer Sevt Group LTD; covered by BNR and blitz.bg (links on [savly.app](https://savly.app/)) |
| **Насметка** (Активни потребители) | [nasmetka.eu](https://nasmetka.eu/how-it-works) | Category browse, brand filters, basket comparison across shops, price alerts | kolkostruva.bg open data only; states 58,028 products, 64 chains, 9,449 stores | Free tier (5 tracked items) plus **€24/year membership** ([nasmetka.eu/subscribe](https://nasmetka.eu/subscribe)) | No public numbers; backed by a national consumer association |
| **Merim** | [merim.bg](https://merim.bg/advisor/basket) | Basket calculator by КЗП category; ranks chains per city by basket total (19 chains in Sofia), map, analyses | КЗП data; claims 200+ chains, 60,000+ products | Free, self-funded, BETA, "Професионалисти" section | Unknown |
| kolkostruva.bg | [kolkostruva.bg](https://kolkostruva.bg/compare) | Cheapest item per category per chain per town | primary source | Government, free | n/a |
| foodprice.bg | [foodprice.bg](https://foodprice.bg/) | Small-basket price monitoring along the supply chain | ДКСБТ; data only to November 2025 | Government, free | Inactive since Nov 2025 |
| Алкохол на оферта / sofia-supermarkets-api | [github.com/StefanBratanov/sofia-supermarkets-api](https://github.com/StefanBratanov/sofia-supermarkets-api) | Scraped offers from 5 Sofia chains; API at api.naoferta.net | brochures and sites | Free, open source | 27 GitHub stars; its roadmap of 18.12.2026 plans to add the КЗП feed |
| Hobby projects | [Tsenko](https://github.com/AVGe0rgiev23/Tsenko), [kzp-prices](https://github.com/beezelbutt94/kzp-prices), [ceni-app](https://github.com/pmitev85-create/ceni-app), [promoradar-data](https://github.com/valerimilanov1990-max/promoradar-data) | KZP or brochure scrapers | | | Code only |

Brochure aggregators (offers only, no per-product price matching):

| Name | URL | Notes |
|---|---|---|
| Broshura.bg | [broshura.bg](https://broshura.bg/) | "Оферти от над 81 търговски вериги"; Android app **1M+ installs, 9.3K reviews** ([Play](https://play.google.com/store/apps/details?id=com.imperiamobile.broshurabg)); no ad scripts detected on the homepage |
| Katalozi.bg | [katalozi.bg](https://katalozi.bg/) | Brochures; ad scripts present |
| Kimbino.bg | [kimbino.bg](https://www.kimbino.bg/) | Brochures; iOS app; ads |
| eBroshura.bg | [ebroshura.bg](https://ebroshura.bg/) | Brochures; ads |
| Моята брошура | [moiatabroshura.bg](https://www.moiatabroshura.bg/) | Brochures; ads |

Not seen anywhere: an optimiser that **splits one basket across two or more shops** with a travel or store-count constraint. Savly and Merim pick the single cheapest chain; Насметка says it compares the basket "между всички магазини". I did not log in to Savly or Насметка to test whether either splits a basket.

## 5. Online grocery catalogues as other data sources

| Channel | Facts | Source |
|---|---|---|
| eBag | Online supermarket, Sofia, Plovdiv and 8 more areas; publishes an MCP server at `https://ebag.bg/mcp` (catalogue, product details, cart) that needs a customer account and OAuth | [ebag.bg/en/llm-info](https://ebag.bg/en/llm-info) |
| eBag market position | Capital.bg calls eBag the online grocery leader (June 2026) | [capital.bg](https://www.capital.bg/biznes/stoki_i_prodajbi/2026/06/09/4909550_pokupkite_na_hrani_onlain_rastat_lider_e_ebag/) |
| Kaufland | No own online shop; sells through Glovo, 10,000+ products, hypermarket prices | [kaufland.bg/dostavka](https://www.kaufland.bg/moyat-kaufland/uslugi/dostavka.html), [economy.bg](https://www.economy.bg/topnews/view/47650/Kaufland-Bylgariya-startira-partnjorstvo-s-Glovo) |
| Billa | Online through Glovo in 8 cities, 10,000+ products | [billa.bg](https://www.billa.bg/vse-poveche-b-lgari-sche-mogat-da-pazaruvat-v-billa-onlain), [mediapool.bg](https://www.mediapool.bg/biznes/onlain-magazinat-na-billa-s-bezplatna-dostavka-pri-porachki-nad-20-evro/) |
| Fantastico | Glovo, and Wolt in Sofia since February 2026 | [capital.bg](https://www.capital.bg/biznes/stoki_i_prodajbi/2026/02/05/4879644_fantastiko_veche_shte_dostavia_produkti_i_prez_wolt_i/) |
| Lidl | No online grocery sales | [capital.bg](https://www.capital.bg/biznes/stoki_i_prodajbi/2026/06/09/4909550_pokupkite_na_hrani_onlain_rastat_lider_e_ebag/) |
| T Market | Online shop tmarketonline.bg | [sofia-supermarkets-api README](https://github.com/StefanBratanov/sofia-supermarkets-api) |

Glovo prices may differ from shelf prices for chains other than Kaufland; I did not verify this. Scraping Glovo or Wolt was not attempted.

## What I did not verify

- Billa, Metro and CBA own-site file URLs: not found in one search and one homepage fetch each. metro.bg returned 403.
- T Market's cloudcart download returned 403; I stopped there as instructed.
- The first date in the kolkostruva.bg archive: only 14 days are linked. A third-party roadmap reports files from 2026-06-01 still download and an October 2025 file returns 404 ([roadmap](https://raw.githubusercontent.com/StefanBratanov/sofia-supermarkets-api/HEAD/docs/sofia-coverage-roadmap.html)); not tested here.
- That roadmap also says "most of Billa's and Kaufland's codes" are EAN-like. My count contradicts it: Kaufland's 2,482 codes are all 8 digits and only 245 (9.9%) pass the EAN-8 check digit, which is the rate random digits give; Billa has 411 codes with letters.
- Traffic numbers for websites: no free source used.
