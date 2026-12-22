/** Money typed into a form, in either language's decimal mark. Client-safe. */

/** "1.75", "1,75" or "-0.30" as minor units; null when it is not a number. */
export function parseMinor(text: string): number | null {
	const trimmed = text.trim().replace(",", ".");
	if (trimmed === "" || !/^-?\d+(\.\d{0,2})?$/.test(trimmed)) return null;
	return Math.round(Number(trimmed) * 100);
}

/** 175 as "1.75", -30 as "-0.30". */
export function minorText(minor: number): string {
	return (minor / 100).toFixed(2);
}
