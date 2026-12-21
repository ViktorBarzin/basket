/**
 * Every Source adapter, from the four group files. A Source is collected
 * only when its slug has an adapter here and a row in `source` (the seed,
 * src/server/db/seed-data.server.ts).
 */
import { bg } from "./groups/bg.server";
import { ukBrowser } from "./groups/uk-browser.server";
import { ukDirect } from "./groups/uk-direct.server";
import { ukFingerprint } from "./groups/uk-fingerprint.server";
import type { SourceAdapter } from "./types.server";

export const adapters: readonly SourceAdapter[] = [
	...ukDirect,
	...ukFingerprint,
	...ukBrowser,
	...bg,
];

export function adapterFor(slug: string): SourceAdapter | null {
	return adapters.find((a) => a.slug === slug) ?? null;
}
