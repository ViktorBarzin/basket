/**
 * Bulgarian Sources: kzp-file, ebag, glovo-kaufland, glovo-billa,
 * glovo-fantastico and lidl-bg-offers. tmarket-online has no adapter: the
 * 2026-12-21 probe of tmarketonline.bg got a Cloudflare challenge (403),
 * so its Source has no route (docs/research/2026-12-21-live-probes.md).
 * registry.server.ts reads this group.
 */
import { ebag } from "../ebag/index.server";
import { glovoBilla } from "../glovo-billa/index.server";
import { glovoFantastico } from "../glovo-fantastico/index.server";
import { glovoKaufland } from "../glovo-kaufland/index.server";
import { kzpFile } from "../kzp-file/index.server";
import { lidlBgOffers } from "../lidl-bg-offers/index.server";
import type { SourceAdapter } from "../types.server";

export const bg: SourceAdapter[] = [
	kzpFile,
	ebag,
	glovoKaufland,
	glovoBilla,
	glovoFantastico,
	lidlBgOffers,
];
