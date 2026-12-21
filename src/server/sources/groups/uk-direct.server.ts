/**
 * UK Sources over plain HTTP: asda-algolia, iceland-algolia, aldi-search, morrisons-ws.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group.
 */
import type { SourceAdapter } from "../types.server";

export const ukDirect: SourceAdapter[] = [];
