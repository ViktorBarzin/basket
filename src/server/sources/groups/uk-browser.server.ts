/**
 * UK Sources over chrome-service: ocado-cdp and sainsburys-cdp. Co-op has no route: its one
 * probe through chrome-service passed Imperva but the page listed no
 * product prices (docs/research/2026-12-21-live-probes.md), so its Source
 * keeps `transport = 'none'` and shows `no_route`.
 * Import each adapter from src/server/sources/<slug>/index.server.ts and
 * list it here; registry.server.ts reads this group.
 */
import { ocadoCdp } from "../ocado-cdp/index.server";
import { sainsburysCdp } from "../sainsburys-cdp/index.server";
import type { SourceAdapter } from "../types.server";

export const ukBrowser: SourceAdapter[] = [ocadoCdp, sainsburysCdp];
