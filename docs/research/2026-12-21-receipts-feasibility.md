# Grocery app, round 2: receipts and personalisation

Researched 2026-12-21 from Sofia egress. Builds on the two earlier reports ([BG](2026-12-21-grocery-compare-bg-feasibility.md), [UK](2026-12-21-grocery-compare-uk-feasibility.md)) and does not repeat them. Every fact has a URL. "Measured" means I checked it myself today against the КЗП archive for 2026-12-20. "Via search index" means a search-engine summary of a page I did not open.

## Answer first

| Question | Answer |
|---|---|
| Can a BG paper receipt line be joined to a КЗП row by code? | **No.** The law does not require a product code on the line, and a sample Kaufland receipt prints none. |
| Can it be matched at all? | **Yes, by inference for basket items:** the receipt gives the chain's ЕИК (the same number is in the КЗП file name), the store, the date and the price paid. Those narrow the КЗП rows to one store on one day. A fuzzy name match plus an exact price match then picks the row. I did not test this on a real receipt. |
| What share of a basket can match? | Only items in the 101 КЗП categories. Kaufland reports 2,482 products to КЗП and sells 10,000+ on Glovo, so most lines have no КЗП row. |
| How do users get itemised receipts in? | **Photo plus LLM extraction** works for every chain. **Lidl Plus** keeps itemised e-receipts, but the only way out is an unofficial API. **Billa** must give purchase data under GDPR (mydata@billa.bg). In the UK, **Tesco** gives a JSON export of item-level purchases. |
| Is the NRA a source? | **No.** The QR code holds only the fiscal memory number, receipt number, date, time and total. The NRA app shows only those fields. |
| Free OCR that fits? | A local vision model (Qwen2.5-VL on Ollama) or Tesseract `bul`. The **Gemini free tier is barred for apps that serve EEA or UK users**. Paid APIs cost $0.04-0.08 a receipt; Veryfi (100 a month) and Tabscanner (200 a month) have free plans. |
| Is someone already doing this in BG? | **Yes:** Leuro (receipt price history, €7.99/month) and SnapReceipt (Gemini receipt reading, free plan plus €2.99-18.99/month). Neither says it predicts repurchase. |

## 1. Bulgarian fiscal receipts and the NRA

### What a receipt must contain (Наредба Н-18, чл. 26, ал. 1)

Source: [Наредба Н-18, Ciela, consolidated text, last amended ДВ бр. 42/2025](https://www.ciela.net/svobodna-zona-normativi/view/2135540645/naredba-%E2%84%96-n-18-ot-13-dekemvri-2006-g-za-registrirane-i-otchitane-na-prodazhbi-v-targovskite-obekti-chrez-fiskalni-ustroystva).

- т. 1-6: seller name and address, shop name and address, receipt number, **ЕИК by ДОПК**, VAT number, cashier.
- т. 7, the item line: "наименование на стоката/услугата, код на данъчна група, количество и стойност по видове закупени стоки или услуги". The name must at least identify the type of goods. Identical goods sold at different prices go on separate lines.
- **т. 7 requires no product code, no barcode and no unit price.**
- т. 16: a QR code. т. 17: the УНП (unique sale number) when listed sales software is used.

### What the QR code holds

- чл. 26, ал. 5 and Приложение 18а: `<FMIN>*<receipt number>*<date YYYY-MM-DD>*<time HH:MM:SS>*<total>`. The fiscal memory number is 8 digits. ([Ciela](https://www.ciela.net/svobodna-zona-normativi/view/2135540645/naredba-%E2%84%96-n-18-ot-13-dekemvri-2006-g-za-registrirane-i-otchitane-na-prodazhbi-v-targovskite-obekti-chrez-fiskalni-ustroystva); format string via search index of the same text)
- **No line items.** For an app, the QR is a free dedupe key and a check on the OCR total.

### NRA services for consumers

- The NRA mobile app scans the QR and shows "дата, час на покупката, стойността на покупката и номер на касовата бележка", then checks whether the NRA received the receipt ([BNT, 12.03.2019](https://bnt.bg/bg/a/nap-pusna-mobilno-prilozhenie-za-proverka-na-falshivi-i-istinski-kasovi-belezhki)). No line items.
- The NRA receipt lottery ended with its third edition on 9.12.2019 (via search index, [pravatami.bg](https://www.pravatami.bg/s/13358)).
- **No NRA service that gives a consumer itemised receipts turned up in any search.** This is absence of evidence.

### Electronic receipts in the law

- чл. 3, ал. 18 (ДВ 38/2024) and ал. 19 (ДВ 42/2025) let some sellers issue the fiscal receipt in electronic form ([Ciela](https://www.ciela.net/svobodna-zona-normativi/view/2135540645/naredba-%E2%84%96-n-18-ot-13-dekemvri-2006-g-za-registrirane-i-otchitane-na-prodazhbi-v-targovskite-obekti-chrez-fiskalni-ustroystva)).
- чл. 25, ал. 13: such a receipt may go to the client's e-mail or be "съхраняване и визуализация в профил на клиента в интернет сайт или мобилно приложение". It is printed on paper on request.
- So a chain app can legally hold the real fiscal receipt. Kaufland says its app does not (section 2).

## 2. Digital receipts in loyalty apps

### Bulgaria

| App | Itemised receipts in app? | Export | Source |
|---|---|---|---|
| **Lidl Plus** | Yes. Scanning the app saves the receipt automatically; receipts can be starred. Only receipts from scanned purchases; no adding afterwards. | Nothing official. Unofficial Python clients fetch receipts as JSON with the user's own login (below). | [lidl.bg/c/lidl-plus](https://www.lidl.bg/c/lidl-plus/s10021179), [Lidl BG FAQ](https://obsluzhvane-i-kontakti.lidl.bg/SelfServiceBG/s/article/%D0%92%D1%8A%D0%B7%D0%BC%D0%BE%D0%B6%D0%BD%D0%BE-%D0%BB%D0%B8-%D0%B5-%D0%B4%D0%B0-%D1%81%D0%B5-%D0%B2%D1%8A%D0%B2%D0%B5%D0%B4%D0%B5-%D0%BA%D0%B0%D1%81%D0%BE%D0%B2%D0%B0-%D0%B1%D0%B5%D0%BB%D0%B5%D0%B6%D0%BA%D0%B0-%D0%B2-%D0%BF%D1%80%D0%B8%D0%BB%D0%BE%D0%B6%D0%B5%D0%BD%D0%B8%D0%B5%D1%82%D0%BE-%D0%B0%D0%BA%D0%BE-%D0%BA%D0%B0%D1%80%D1%82%D0%B0%D1%82%D0%B0-%D0%BD%D0%B5-%D0%B5-%D1%81%D0%BA%D0%B0%D0%BD%D0%B8%D1%80%D0%B0%D0%BD%D0%B0-%D0%B2-%D0%BC%D0%B0%D0%B3%D0%B0%D0%B7%D0%B8%D0%BD%D0%B0) (via search index) |
| **Kaufland Card XTRA** | Yes, "информация за извършените покупки в дигитален формат", on by default. It "няма характер на „касова бележка“". | Terms say nothing about export. History is deleted or anonymised when participation ends; inactive over 1 year may end it. | [Kaufland loyalty terms v1_0, May 2026](https://content.kaufland.com/bg/bg/kapp/content/termsandconditionsloyalty/v1_0.html) |
| **BILLA App** | Not found. The app holds the digital card, vouchers and turnover. | Privacy policy: card number is processed with receipt data and kept 10 years; access and portability "в структуриран, широко използван и машинно четим формат" via **mydata@billa.bg**. The policy does not list item lines. | [billa.bg privacy policy](https://www.billa.bg/politika-za-poveritelnost-za-klientite-v-magazinite) |
| **Фантастико Ф Клуб** (new, Nov 2026) | Lists "Дигитална касова бележка". | v1.0.7 (December 2026) added "споделяне на касова бележка". Share format not stated. 69 ratings, 4.7. | [App Store](https://apps.apple.com/bg/app/%D1%84%D0%B0%D0%BD%D1%82%D0%B0%D1%81%D1%82%D0%B8%D0%BA%D0%BE-%D1%84-%D0%BA%D0%BB%D1%83%D0%B1/id6758336996) |
| **T MARKET "Благодаря"** | Physical card only; registration at loyaltyweb.tmarket.bg. No app or e-receipt found. | n/a | [tmarket.bg](https://tmarket.bg/page/loyalna-karta-blagodarya-2) (via search index) |

A bg-mamma user (2026) says Lidl Plus receipts are a near copy of the paper ones, while the Kaufland app shows a list of what was bought and its cost ([bg-mamma Кауфланд тема 81](https://www.bg-mamma.com/?topic=1880665.600), via search index).

**GDPR route for every chain.** Art. 15 (access) and Art. 20 (portability) of the [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj) apply to loyalty purchase records. The answer is due within one month (Art. 12(3)). An app can ask users to send it the export, but each chain decides the format.

### Lidl Plus unofficial API

- [Andre0512/lidl-plus](https://github.com/Andre0512/lidl-plus) (MIT, unofficial, last updated Aug 2024): login "by simulating the app login"; `receipt --all > data.json`. Example item: `"name": "Vegane Frikadellen"`, `"currentUnitPrice": "2,19"`, `"quantity": "1"`, `"taxGroupName": "A"`, **`"codeInput": "4023456245134"`** (13 digits, EAN-shaped), plus discounts.
- Maintained forks: [yagueto/lidl-plus](https://github.com/yagueto/lidl-plus) (working Aug 2025), [zsobix/lidlplus-api](https://github.com/zsobix/lidlplus-api), [BlackDark/fork-lidlplus-api](https://github.com/BlackDark/fork-lidlplus-api) (PDF export) (via search index).
- [erwindamsma/lidl-receipts-analyser](https://github.com/erwindamsma/lidl-receipts-analyser): Dutch receipts after about 2022 come as `htmlPrintedReceipt` with no JSON items (via search index). So the structured `codeInput` may not exist for BG receipts either; not checked.
- Using it means the app handles the user's Lidl credentials or refresh token against an undocumented API. That is a terms and trust risk, and it can break at any Lidl change ("can stop working at anytime!", README).

### UK

| Programme | Itemised history | Export | Source |
|---|---|---|---|
| **Tesco Clubcard** | Yes | Self-service data portability tool: a .zip with a transactions JSON, "a list of items" with "quantity, date, timestamp, and card type". A 2015-2022 study set had 893,414 transactions of 65,310 named items. Pre-2019 rows carry short till names. | [Bristol JGI blog, Jan 2026](https://jeangoldinginstitute.blogs.bristol.ac.uk/2026/01/13/visualisation-tool-for-enhancing-public-engagement-using-supermarket-loyalty-card-data/), [tesco-upload parser](https://github.com/pdvsn99/tesco-upload) (via search index). tesco.com/account/data-portability returned **403** to me. |
| **Lidl Plus UK** | Yes, itemised e-receipts, valid for returns; paper can be switched off | Same as BG | [lidl.co.uk/c/lidl-plus](https://www.lidl.co.uk/c/lidl-plus/s10023095), [Lidl UK care](https://customer.care.lidl.co.uk/SelfServiceUK/s/article/Is-it-possible-to-return-products-using-the-digital-rather-than-paper-receipt-1547648037240-en-UK) (via search index); receipt search removed in 2025 per [MSE forum](https://forums.moneysavingexpert.com/discussion/6594208/lidl-plus-app-can-no-longer-search-digital-receipts) |
| **Sainsbury's Nectar** | App shows points transactions, not items (Sainsbury's own reply, 2022) | SAR by e-mail; a researcher got Clubcard and Nectar data free within 4 weeks; item detail not stated | [Sainsbury's on X](https://x.com/sainsburys/status/1543235140654141445), [Medium, Leeds](https://medium.com/globalfoodleeds/should-we-let-supermarkets-know-who-we-are-in-return-for-better-deals-68536ce6b919), [getmysar](https://getmysar.com/subject-access-request/sainsburys) (via search index) |
| **Asda Rewards** | Not verified. Terms mention no digital receipts. | Unknown | [asda.com/terms/rewards](https://www.asda.com/terms/rewards) (via search index; asda.com returned 403 in round 1) |

## 3. How BG receipt lines look and whether they match КЗП

### Paper receipt sample

A Kaufland receipt from 04.11.2013, posted on Facebook and reprinted by [plovdiv24.bg](https://www.plovdiv24.bg/novini/Bylgaria/Kasova-belezhka-ot-Kaufland-ot-2013-g-pokaza-kolko-mnogo-neshta-sme-kupuvali-za-126-leva-1747645) (image `i.id24.bg/im/g/51900_2.jpg`). Lines as I read them:

```
Кроасан шок.65г                 0,35 Б
2,85000кг x 1,19лв/кг
Картофи Червени кг              3,39 Б
Happy fresh 15 бр               0,28 Б
Color Sens боя                  3,99 Б
Ръкавици                        1,99 Б
ОБЩО СУМА                     126,05
0000093790   04.11.2013   16:36   ФИСКАЛЕН БОН
```

- Short names of about 20-25 characters, brand often cut ("Мег1 15 бр"), a tax group letter, and weighed goods on two lines. **No article code or EAN printed.**
- The sample is 13 years old. I found no recent BG receipt image I could read; that gap remains.
- Cashiers key some items by an in-store code, and Lidl staff type a number when the barcode fails (bg-mamma, [via search index](https://www.bg-mamma.com/?topic=1681474.495)). That code is not shown to the customer as a field.
- Promotion rules at Kaufland reject receipts where the product shows as "item 1" or the brand is missing ([spechelinagradi](https://www.spechelinagradi.com/2026/07/specheli-nagradi-zagorka-kaufland.html), via search index). Names on BG receipts are not always specific.

### Is the receipt code the КЗП code?

| Chain | КЗП code (measured) | Code a user can see | Same numbering? |
|---|---|---|---|
| Kaufland | 8-digit, leading zeros: `00090552` Шеф Месар цяло пиле, `01000437` Пилешко филе | Glovo listings append an 8-digit code to the name: "Шеф Месар, пилешко филе 650 г / 00091220" ([Glovo Kaufland Sofia](https://glovoapp.com/bg/en/sofia/kaufland-sof/?content=peleni-c.299313853), via search index) | **Likely.** Same format and brand range; `00091220` itself is outside the КЗП basket, so not a proven 1:1. Paper receipt shows no code. |
| T Market | 7-digit: `1002862` Извара OLYMPUS 400гр, `395003` Прясно мляко ВЕРЕЯ 3% 1л | tmarketonline.bg JSON-LD: `"sku":"1002863"` (Прясно мляко OLYMPUS 1.7%) **and** `"barcode":"5202178009327"`, price 1.49 € (measured, [product page](https://tmarketonline.bg/product/pryasno-mlyako-olympus-17-1-l)) | **Very likely.** Adjacent numbers, same naming style. The online shop maps internal code to EAN. 1.7% milk is outside category 6, so no exact row to compare. |
| eBag | 6-digit: `922399` Прясно Мляко Верея 3% - 1 л, 1.73 | Product URL id `635267` for the same milk ([ebag.bg](https://www.ebag.bg/priasno-mliako-vereia-3/635267)); price 1.73 € matches | **No**, the URL id differs from the КЗП code. Names and prices match. |
| Lidl | 7-digit: `7201323` Vereya Прясно мляко 3% | Lidl Plus `codeInput` is EAN-shaped in the German example | **Unknown** for BG. |

### Matching method this supports (not tested)

1. **Chain:** the receipt prints the ЕИК (т. 4). Every КЗП file name ends in the same ЕИК (`Кауфланд България_131129282.csv`, measured). Exact join.
2. **Store:** the receipt prints the shop address (т. 2); КЗП has the store string and EKATTE. Fuzzy match once per store, then cache.
3. **Day:** the КЗП file of the receipt date.
4. **Line:** filter rows to that store and day, keep those whose retail or promo price equals the line's unit price, then fuzzy-match the short name. The 101-category code narrows the type.
5. **Outside the basket:** no КЗП row. These lines need the chain's own catalogue (Glovo, tmarketonline.bg, eBag) or the user's own price history.

## 4. Receipt OCR options

| Option | Free allowance | Paid price | Bulgarian | Line items | Source |
|---|---|---|---|---|---|
| **Gemini API** | Free tier exists, but **"You may use only Paid Services when making API Clients available to users in the European Economic Area"**, Switzerland or the UK | Paid per token | Yes (SnapReceipt and Grocyy use it) | Yes | [Gemini API terms, effective 23.03.2026](https://aistudio.google.com/docs/terms) |
| **Local VLM, Qwen2.5-VL** | Free, self-hosted; Ollama tags 3b, 7b, 32b, 72b | Own GPU | Not measured on BG receipts | Yes | [ollama.com/library/qwen2.5vl](https://ollama.com/library/qwen2.5vl) (measured) |
| **Tesseract** | Free; `bul.traineddata` in tessdata_best | none | Yes | Text only, needs own parser | [tessdata_best/bul](https://github.com/tesseract-ocr/tessdata_best/blob/main/bul.traineddata) (measured, HTTP 200) |
| **Veryfi** | 100 documents a month, "$0 forever" after a 14-day trial; "Document to JSON" marked not included on Free | $0.08 a receipt, Starter $500/month in credits | Not stated | Line items to SKU is a paid add-on | [veryfi.com/pricing](https://www.veryfi.com/pricing/) |
| **Tabscanner** | 200 credits a month, no card | $24/month for 300; $0.06-0.08 a scan | Not stated; "Regional configs" | Not stated | [tabscanner.com/pricing](https://tabscanner.com/pricing/) |
| **Mindee** | 14-day trial only | 44/month (annual), 6,000 credits, about 0.044 a page | Not stated | Not stated | [mindee.com/pricing](https://www.mindee.com/pricing) |

Accuracy figures found (none on Bulgarian receipts):

| Result | Figure | Source |
|---|---|---|
| Veryfi on its own receipt test | 99.56% line-item accuracy (vendor claim) | [Veryfi blog](https://www.veryfi.com/technology/line-item-extraction-accuracy-benchmarks/) |
| Gemini Flash Lite, zero-shot, line-item F1 (name and price both right) | 0.837 | [doclens](https://github.com/Harshchoubey55/doclens) (hobby benchmark) |
| Qwen2.5-VL-3B zero-shot / QLoRA, line-item F1 | 0.617 / 0.664 | same |
| Tesseract plus regex vs Qwen2.5-VL-3B plus QLoRA, WildReceipt micro-F1 | 0.115 vs 0.781 | [ReceiptVLM](https://github.com/rexremigius/ReceiptVLM) |
| Gemini 2.5 Flash vs Qwen2.5-VL-7B, ExStrucTiny | 69.5 vs 48.2 | [arXiv 2602.12203](https://arxiv.org/pdf/2602.12203) |

What this means for the app: Tesseract alone is far behind on structured lines. A local 7B vision model is the only zero-cost option that is allowed for EU users. Its accuracy on short Cyrillic thermal-paper lines is unmeasured; a test on 20-30 real receipts would settle it. SnapReceipt says Gemini reads "съкратените артикули на кирилица, единичните цени и ДДС" ([vratsa.eu, 15.10.2026](https://vratsa.eu/news/17920840831257/SnapReceipt-8211-balgarsko-prilozhenie-za-upravlenie-na-semeyniya-byudzhet)), without numbers.

## 5. Existing receipt apps

### Bulgaria

| App | What it does with receipts | Model | Evidence |
|---|---|---|---|
| **Leuro** | Photo of receipt; reads "магазина, продуктите, цените, датата" in about 5 s; personal price history; finds "твоите редовни продукти на промоция"; push at +15% price rise. Best on Kaufland, Lidl, Billa, Fantastico. | 3-day trial, then **€7.99/month**; 1 free scan; weekly promo data public | [leuro.app/faq](https://leuro.app/faq), [App Store](https://apps.apple.com/bg/app/leuro/id6757723642): first release 27 Jan (year not shown, © 2026), 2 ratings |
| **SnapReceipt** | Gemini reads receipts line by line, sorts spend into categories in euro, PDF invoices, voice entry | Free plan without ads, unlimited scans; €2.99/5.99/9.99 a month; family €11.99/18.99 | [vratsa.eu](https://vratsa.eu/news/17920840831257/SnapReceipt-8211-balgarsko-prilozhenie-za-upravlenie-na-semeyniya-byudzhet), company Виван Хелт Проджектс ООД |
| **Savly** | Users add prices "от рафта или от касовата бележка", shared with all; photo of shelf labels for a running total. No purchase history or repurchase feature stated. | Free | [savly.app/about.php](https://savly.app/about.php) |
| **koshnica** (GitHub) | Photo of product, receipt or list; Claude reads it into an inbox; prices from kolkostruva.bg and brochures | Open source | [Kr1sko/koshnica](https://github.com/Kr1sko/koshnica) (via search index) |
| NRA app | Receipt authenticity only (section 1) | Government | [BNT](https://bnt.bg/bg/a/nap-pusna-mobilno-prilozhenie-za-proverka-na-falshivi-i-istinski-kasovi-belezhki) |

**Not found in BG:** an app that predicts when to buy again and from which shop.

### Restock prediction elsewhere

| App | Method | Model | Source |
|---|---|---|---|
| **Grocyy** (US) | Gemini receipt scan; "calculates average days between purchases" and predicts the next shop | 5 free scans a month, Pro price not shown | [grocyy.com](https://grocyy.com/) |
| **Fango** (likely Finland) | Photo or PDF; "Buy regularly" uses "roughly your last dozen receipts" and the usual days between purchases; "Neither uses AI" | 1-month trial, then subscription | [fango.fi blog](https://fango.fi/en/blog/grocery-list-that-knows-what-youre-about-to-run-out-of/) |
| **Velara** (Android) | Restock tracker from purchase patterns | Not checked | [Google Play](https://play.google.com/store/apps/details?id=com.velara.app&hl=en_US) (via search index) |
| **Grocy** + LidGroSyncer | Self-hosted stock app fed by Lidl Plus receipts | Open source | [LidGroSyncer](https://github.com/vorostamas/LidGroSyncer) (via search index) |

The method in all three is the average gap between purchases. None publishes accuracy.

### Receipt rewards apps (US and UK)

| App | Business model | Scale | Source |
|---|---|---|---|
| **Fetch** (US) | Brands pay for offers and media, matched to receipts | $500M revenue run rate, **12.5M MAU**, 11M receipts a day (Q4 2024, company release) | [PR Newswire via Yahoo, 11.03.2025](https://finance.yahoo.com/news/fetch-reports-strong-momentum-2025-130000263.html) |
| **Receipt Hog** (US) | Owned by Numerator (Kantar); receipt data "may be used in market research reports for the brands that purchase this data"; 1,000 coins = $5 | n/a | via search index, [moneypantry](https://moneypantry.com/receipt-hog-review/) |
| **CheckoutSmart** (UK) | Cashback on listed products after receipt upload; brands pay and get "detailed results on who bought" | n/a | [checkoutsmart.global](https://www.checkoutsmart.global/smartactivation), [App Store](https://apps.apple.com/gb/app/checkoutsmart-grocery-cashback/id781550042) (via search index) |
| **Shopmium** (UK) | Cashback; user photographs receipt and scans product barcodes; brand-funded | n/a | [shopmium.com/uk](https://www.shopmium.com/uk) (via search index) |

The money in receipt scanning comes from brands buying offers or purchase data, not from users. In BG, the two receipt apps charge users directly (€7.99 Leuro; €2.99+ SnapReceipt).

## 6. Scraping sources outside the КЗП basket

At most robots.txt and one catalogue page per site, fetched with `curl -4`.

| Site | robots.txt (measured) | Catalogue page (measured) | Codes | Terms on automated access |
|---|---|---|---|---|
| **eBag.bg** | Allows all except search filter parameters (`refinementList`, `sortBy`, `toggle`, `hierarchicalMenu`); sitemap listed | `ebag.bg/categories/priasno-mliako/1608`: HTTP 200, 9.7 KB shell, **prices rendered by JavaScript**, not in the HTML. Search index shows product pages carry structured price data. | URL id (6-digit) is not the КЗП code | Terms not found. eBag runs an official MCP server (account and OAuth needed, round 1); its docs page also renders client-side. |
| **Glovo** (Kaufland, Billa, Fantastico) | `Allow: /`; blocks only embedded views, order sharing, password recovery; bans PetalBot | The old category URL redirected to a "page doesn't exist" page; I stopped there. Search index shows names with Kaufland 8-digit codes and prices in лв and € | Kaufland code in the product name (section 3) | Global terms at docs.glovoapp.com returned **403**; not read. A scraping vendor says Glovo forbids unauthorised extraction ([realdataapi](https://www.realdataapi.com/glovo-scraper.php), not neutral). |
| **tmarketonline.bg** (T Market) | Allows catalogue; blocks cart, checkout, tags, wishlist; **`Crawl-Delay: 3`**; publishes `llms.txt` | Product page HTTP 200; JSON-LD `Product` with `sku`, `barcode` (EAN-13), `price` 1.49 EUR | sku matches the КЗП code format; EAN given | Not checked |

Not fetched: Billa and Kaufland own sites (Billa and Kaufland sell online only through Glovo, round 1); Fantastico has no product pages (homelab memory, Nov 2026).

## Requests refused today

| URL | Result |
|---|---|
| tesco.com/account/data-portability | HTTP 403 |
| blitz.bg (Kaufland receipt article) | HTTP 403 |
| docs.glovoapp.com/en/global/terms | HTTP 403 |

I stopped at each and did not retry.

## Not verified

- A recent (2025-2026) Bulgarian paper receipt image; the only one read is from 2013.
- Whether Lidl Plus BG e-receipts carry `codeInput`, and whether it equals Lidl's 7-digit КЗП code.
- Whether the Kaufland app or Fantastico Ф Клуб shows article codes, and the Fantastico share format.
- What Billa or Kaufland return to a GDPR access or portability request.
- The matching method in section 3 on a real receipt.
- Accuracy of any OCR option on Bulgarian thermal receipts.
- Asda Rewards and Sainsbury's itemised history.
