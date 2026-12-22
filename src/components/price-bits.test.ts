import { describe, expect, test } from "bun:test";

import { translator } from "#/lib/i18n";
import { staleReasonText } from "./price-bits";

describe("staleReasonText", () => {
	test("fresh.stale-after-limit: a partial Source's stale row says the Source stopped seeing it, not that the Source failed", () => {
		const en = translator("en");
		expect(staleReasonText({ kind: "not_seen", days: 2 }, en)).toBe(
			"Not seen by its source for more than 2 days.",
		);
		expect(staleReasonText({ kind: "no_good_run", days: 2 }, en)).toBe(
			"Its source has had no good run for more than 2 days.",
		);
		expect(staleReasonText({ kind: "offer_ended" }, en)).toBe(
			"The offer has ended.",
		);
		expect(
			staleReasonText({ kind: "not_seen", days: 14 }, translator("bg")),
		).toBe("Източникът не я е виждал повече от 14 дни.");
	});
});
