/**
 * UK Sources over plain HTTP: asda-algolia, iceland-algolia, aldi-search, morrisons-ws.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group.
 */
import { aldiSearch } from "../aldi-search/index.server";
import { asdaAlgolia } from "../asda-algolia/index.server";
import { icelandAlgolia } from "../iceland-algolia/index.server";
import { morrisonsWs } from "../morrisons-ws/index.server";
import type { SourceAdapter } from "../types.server";

export const ukDirect: SourceAdapter[] = [
	asdaAlgolia,
	icelandAlgolia,
	aldiSearch,
	morrisonsWs,
];
