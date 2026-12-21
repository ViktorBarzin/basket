/**
 * UK Sources over the curl_cffi sidecar: tesco-xapi, sainsburys-api, waitrose-content, ms-plp, lidl-gb, and lidl-gb-leaflet.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group.
 */
import type { SourceAdapter } from "../types.server";

export const ukFingerprint: SourceAdapter[] = [];
