/**
 * The Lidl product items on a lidl.bg page: the JSON in each
 * `data-grid-data` attribute (research R6). lidl-gb's parser
 * (../lidl-gb/parse.server.ts) reads each item; lidl.co.uk serves the same
 * item data from its search service.
 */

const ENTITIES: Record<string, string> = {
	quot: '"',
	amp: "&",
	apos: "'",
	lt: "<",
	gt: ">",
	nbsp: "\u00a0",
};

export function unescapeHtml(text: string): string {
	return text.replace(
		/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
		(whole, name: string) => {
			if (name.startsWith("#x") || name.startsWith("#X"))
				return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
			if (name.startsWith("#"))
				return String.fromCodePoint(Number(name.slice(1)));
			return ENTITIES[name.toLowerCase()] ?? whole;
		},
	);
}

/** The JSON of every `data-grid-data` attribute on a page. */
export function gridItems(html: string): unknown[] {
	const out: unknown[] = [];
	for (const m of html.matchAll(/data-grid-data="([^"]*)"/g)) {
		try {
			out.push(JSON.parse(unescapeHtml(m[1] ?? "")));
		} catch {
			out.push(null);
		}
	}
	return out;
}
