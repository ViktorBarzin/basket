/**
 * The `leaflet.offers` call (contracts/claude-calls.md): one leaflet page's
 * text, or its JPEG when it has no text layer, to claude-agent-service
 * (haiku, no tools), which lists the page's grocery offers.
 *
 * `lidl_plus` is an optional field beyond the contract's shape: true when
 * the price needs the Lidl Plus app, so it becomes a Card price
 * (price.card-needs-card).
 */
import { z } from "zod";

import type { ClaudeClient, ContentPart } from "#/server/claude/client.server";

const isoDate = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/)
	.nullish()
	.catch(null);

export const offer = z.object({
	name: z.string().min(1),
	price: z.number().positive(),
	was_price: z.number().positive().nullish(),
	unit_text: z.string().nullish(),
	valid_from: isoDate,
	valid_to: isoDate,
	lidl_plus: z.boolean().nullish(),
});

export type Offer = z.infer<typeof offer>;

const answer = z.object({ offers: z.array(z.unknown()) });

export const SYSTEM = `You read one page of a Lidl GB weekly leaflet and list its grocery offers.
Answer with JSON only, in this shape:
{"offers": [{"name": "...", "price": 1.45, "was_price": null, "unit_text": "2.272L", "valid_from": null, "valid_to": null, "lidl_plus": false}]}
Rules:
- One entry per product with a single-item price in pounds. Leave out multi-buys ("3 for £5"), "save 30% when you buy 3", and items with no price.
- List food, drink and household groceries only. Leave out clothing, tools, electronics, furniture, toys and other non-food items.
- name: brand and product as printed, with the pack size if shown, such as "MILBONA Semi Skimmed Milk 2.272L".
- price: the price a shopper pays, as a number, such as 1.45 (convert "89p" to 0.89).
- was_price: the regular or previous price when the page shows one, else null.
- lidl_plus: true when the price needs Lidl Plus ("With Lidl Plus", "Lidl Plus price"); then was_price is the regular price.
- unit_text: the pack size as printed, such as "500g", "6 Pack" or "2.272L", else null.
- valid_from and valid_to: dates as YYYY-MM-DD only when the page prints dates for that offer, else null.
The user message gives the leaflet's own dates; use them only to read short dates such as "27/12".`;

/** Asks for one page's offers; a page with neither text nor image is skipped. */
export async function leafletOffers(
	claude: ClaudeClient,
	page: { text: string; jpegBase64: string | null },
	leaflet: { validFrom: string; validTo: string; pageIndex: number },
	signal: AbortSignal,
): Promise<{ offers: Offer[]; unreadable: number }> {
	const header: ContentPart = {
		type: "text",
		text: JSON.stringify({
			chain: "Lidl",
			country: "GB",
			currency: "GBP",
			page: leaflet.pageIndex,
			valid_from: leaflet.validFrom,
			valid_to: leaflet.validTo,
		}),
	};
	const body: ContentPart =
		page.text.trim().length > 0
			? { type: "text", text: page.text }
			: {
					type: "image_url",
					image_url: { url: `data:image/jpeg;base64,${page.jpegBase64}` },
				};
	const result = await claude.completeJson({
		model: "haiku",
		system: SYSTEM,
		user: [header, body],
		schema: answer,
		signal,
	});
	const offers: Offer[] = [];
	let unreadable = 0;
	for (const raw of result.offers) {
		const parsed = offer.safeParse(raw);
		if (parsed.success) offers.push(parsed.data);
		else unreadable += 1;
	}
	return { offers, unreadable };
}
