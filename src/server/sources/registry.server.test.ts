import { describe, expect, test } from "bun:test";

import { seedSources } from "../db/seed-data.server";
import { adapters } from "./registry.server";

describe("registry", () => {
	test("slugs are unique", () => {
		const slugs = adapters.map((a) => a.slug);
		expect(new Set(slugs).size).toBe(slugs.length);
	});

	test("every adapter has a seeded Source whose settings its schema accepts", () => {
		for (const adapter of adapters) {
			const seeded = seedSources.find((s) => s.slug === adapter.slug);
			expect(seeded, adapter.slug).toBeDefined();
			const parsed = adapter.settings.safeParse(seeded?.settings ?? {});
			expect(parsed.success, `${adapter.slug}: ${parsed.error?.message}`).toBe(
				true,
			);
			expect(seeded?.coverage, adapter.slug).toBe(adapter.coverage);
		}
	});
});
