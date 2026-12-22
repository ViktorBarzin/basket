/**
 * The one rule for a Product's photo address (product.photo), shared by the
 * adapters, the run engine and the page: an absolute https address of at
 * most 1,000 characters. Anything else is no photo. The browser loads the
 * photo straight from the Chain's own address, so only https is allowed.
 */
export const PHOTO_URL_MAX = 1000;

/** The trimmed address when it is a usable photo address, else null. */
export function photoUrl(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const url = value.trim();
	if (url.length === 0 || url.length > PHOTO_URL_MAX) return null;
	if (!url.startsWith("https://")) return null;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	if (parsed.protocol !== "https:" || parsed.hostname === "") return null;
	return url;
}
