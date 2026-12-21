/**
 * UK Sources over the curl_cffi sidecar: tesco-xapi, sainsburys-api, waitrose-content, ms-plp, lidl-gb, and lidl-gb-leaflet.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group. lidl-gb-leaflet reads
 * its overview directly and only its PDFs through the sidecar.
 */
import { lidlGb } from "../lidl-gb/index.server";
import { lidlGbLeaflet } from "../lidl-gb-leaflet/index.server";
import { msPlp } from "../ms-plp/index.server";
import { sainsburysApi } from "../sainsburys-api/index.server";
import { tescoXapi } from "../tesco-xapi/index.server";
import type { SourceAdapter } from "../types.server";
import { waitroseContent } from "../waitrose-content/index.server";

export const ukFingerprint: SourceAdapter[] = [
	tescoXapi,
	sainsburysApi,
	waitroseContent,
	msPlp,
	lidlGb,
	lidlGbLeaflet,
];
