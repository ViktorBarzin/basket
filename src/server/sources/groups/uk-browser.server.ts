/**
 * UK Sources over chrome-service: ocado-cdp, and coop-cdp if the Co-op probe finds a route.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group.
 */
import type { SourceAdapter } from "../types.server";

export const ukBrowser: SourceAdapter[] = [];
