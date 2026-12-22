/**
 * The real key a mistyped one most likely meant, for the "did you mean"
 * note on `/explore` and the API's invalid_view message
 * (explore.view-in-link). First a key that contains the text (the shortest),
 * then the nearest key by edit distance, within a third of its length.
 */
export function suggestKey(
	value: string,
	candidates: readonly string[],
): string | null {
	const text = value.trim().toLowerCase();
	if (!text || candidates.length === 0) return null;
	const containing = candidates
		.filter((c) => c.toLowerCase().includes(text))
		.sort((a, b) => a.length - b.length || a.localeCompare(b));
	if (containing[0]) return containing[0];
	let best: string | null = null;
	let bestDistance = Number.POSITIVE_INFINITY;
	for (const c of candidates) {
		const d = editDistance(text, c.toLowerCase());
		if (d < bestDistance) {
			best = c;
			bestDistance = d;
		}
	}
	return bestDistance <= Math.max(2, Math.floor(text.length / 3)) ? best : null;
}

function editDistance(a: string, b: string): number {
	let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			current[j] = Math.min(
				(previous[j] ?? 0) + 1,
				(current[j - 1] ?? 0) + 1,
				(previous[j - 1] ?? 0) + cost,
			);
		}
		previous = current;
	}
	return previous[b.length] ?? 0;
}
