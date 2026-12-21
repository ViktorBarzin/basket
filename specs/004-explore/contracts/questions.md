# Contract: the 10 set questions

The spec's outcomes (outcome.any-question-one-view, outcome.agent-answers-cold, outcome.agent-matches-ui) are measured on these. Each has one View. The test fixture `src/test/explore-data.ts` builds a day of Prices where each answer is known, and `src/test/questions.ts` holds these Views as data, imported by the unit, HTTP, MCP and e2e tests. Type and Category slugs are the ones the seed files define; when the build writes the seed, it keeps this file and `questions.ts` in step.

| # | Question | View | Answer is |
|---|---|---|---|
| 1 | Which Chain is cheapest for dairy in London today? | `{"show":"index","countries":["GB"],"categories":["dairy-eggs"]}` | the row with `cheapest: true` |
| 2 | With my Clubcard, which Chain is cheapest in each Category in the UK? | `{"show":"index","countries":["GB"],"cards":true}` | the `cheapest` row per Category |
| 3 | What is the cheapest semi-skimmed milk at each London Chain this week? | `{"show":"groups","countries":["GB"],"types":["semi-skimmed-milk-2-pints"],"when":{"from":"<today-6>","to":"<today>"},"groupBy":["chain"],"sort":[{"by":"min","dir":"asc"}]}` | `minUnit` per Chain |
| 4 | UK dairy promo prices in the last 7 days, by Chain, cheapest first | `{"show":"groups","countries":["GB"],"categories":["dairy-eggs"],"kinds":["promo"],"when":{"from":"<today-6>","to":"<today>"},"groupBy":["chain"],"sort":[{"by":"min","dir":"asc"}]}` | the spec's independent test for story 2 |
| 5 | Which Tesco drinks have a Clubcard price today? | `{"show":"prices","countries":["GB"],"chains":["gb-tesco"],"categories":["drinks"],"kinds":["card"]}` | the Price rows |
| 6 | Median unit price per Category at Aldi and Lidl | `{"show":"pivot","countries":["GB"],"chains":["gb-aldi","gb-lidl"],"pivot":{"rows":"category","cols":"chain","value":"median"}}` | the cells |
| 7 | Which Sofia Store has the cheapest fresh milk 3%, 1 L today? | `{"show":"prices","countries":["BG"],"types":["fresh-milk-3-1l"],"sort":[{"by":"unitPrice","dir":"asc"}],"pageSize":5}` | the first row's Store |
| 8 | Which Chain is cheapest for bakery in Sofia? | `{"show":"index","countries":["BG"],"categories":["bakery"]}` | the row with `cheapest: true` |
| 9 | Which butter brand is cheapest per kg in the UK? | `{"show":"groups","countries":["GB"],"types":["butter-250g"],"groupBy":["brand"],"sort":[{"by":"min","dir":"asc"}]}` | the first group |
| 10 | Which Kaufland Prices this week are online only? | `{"show":"prices","countries":["BG"],"chains":["bg-kaufland"],"sourceKinds":["online"],"when":{"from":"<today-6>","to":"<today>"}}` | the Price rows |

`<today>` is the fixture's day in the tests, and the real day in the manual checks.

## How each outcome uses them

- **outcome.agent-matches-ui** (automated): for each question, `runViewFn` rows, `/api/v1/query` rows and MCP `tools/call` rows are deep-equal; the e2e test opens `/explore?<question's search>` and the table's rows equal the API's.
- **outcome.explore-fast** (automated): each question's `runView` on the R5 data set finishes in under 1 s; so does changing one filter of question 4.
- **outcome.any-question-one-view** (by hand, quickstart.md): a person who has not used Basket answers each question from `/explore`, timed.
- **outcome.agent-answers-cold** (by hand, quickstart.md): a fresh agent with only a token and the address answers each question; its answers are compared with the "Answer is" column.
