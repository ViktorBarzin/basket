/**
 * The 10 set questions of specs/004-explore/contracts/questions.md as
 * Views, with `<today>` taken from the fixture day (src/test/explore-data.ts).
 * The unit, HTTP and MCP tests import them, so every surface answers the
 * same Views (outcome.agent-matches-ui).
 */
import { addDays } from "#/lib/dates";
import type { ViewInput } from "#/lib/view";

export interface Question {
	n: number;
	question: string;
	view: ViewInput;
}

export function questions(today: { gb: string; bg: string }): Question[] {
	const week = (d: string) => ({ from: addDays(d, -6), to: d });
	return [
		{
			n: 1,
			question: "Which Chain is cheapest for dairy in London today?",
			view: { show: "index", countries: ["GB"], categories: ["dairy-eggs"] },
		},
		{
			n: 2,
			question:
				"With my Clubcard, which Chain is cheapest in each Category in the UK?",
			view: { show: "index", countries: ["GB"], cards: true },
		},
		{
			n: 3,
			question:
				"What is the cheapest semi-skimmed milk at each London Chain this week?",
			view: {
				show: "groups",
				countries: ["GB"],
				types: ["semi-skimmed-milk-2-pints"],
				when: week(today.gb),
				groupBy: ["chain"],
				sort: [{ by: "min", dir: "asc" }],
			},
		},
		{
			n: 4,
			question:
				"UK dairy promo prices in the last 7 days, by Chain, cheapest first",
			view: {
				show: "groups",
				countries: ["GB"],
				categories: ["dairy-eggs"],
				kinds: ["promo"],
				when: week(today.gb),
				groupBy: ["chain"],
				sort: [{ by: "min", dir: "asc" }],
			},
		},
		{
			n: 5,
			question: "Which Tesco drinks have a Clubcard price today?",
			view: {
				show: "prices",
				countries: ["GB"],
				chains: ["gb-tesco"],
				categories: ["drinks"],
				kinds: ["card"],
			},
		},
		{
			n: 6,
			question: "Median unit price per Category at Aldi and Lidl",
			view: {
				show: "pivot",
				countries: ["GB"],
				chains: ["gb-aldi", "gb-lidl"],
				pivot: { rows: "category", cols: "chain", value: "median" },
			},
		},
		{
			n: 7,
			question: "Which Sofia Store has the cheapest fresh milk 3%, 1 L today?",
			view: {
				show: "prices",
				countries: ["BG"],
				types: ["fresh-milk-3-1l"],
				sort: [{ by: "unitPrice", dir: "asc" }],
				pageSize: 5,
			},
		},
		{
			n: 8,
			question: "Which Chain is cheapest for bakery in Sofia?",
			view: { show: "index", countries: ["BG"], categories: ["bakery"] },
		},
		{
			n: 9,
			question: "Which butter brand is cheapest per kg in the UK?",
			view: {
				show: "groups",
				countries: ["GB"],
				types: ["butter-250g"],
				groupBy: ["brand"],
				sort: [{ by: "min", dir: "asc" }],
			},
		},
		{
			n: 10,
			question: "Which Kaufland Prices this week are online only?",
			view: {
				show: "prices",
				countries: ["BG"],
				chains: ["bg-kaufland"],
				sourceKinds: ["online"],
				when: week(today.bg),
			},
		},
	];
}
