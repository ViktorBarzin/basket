import { describe, expect, test } from "bun:test";

import { csvLine, decimalMoney } from "./csv";

describe("csv", () => {
	test("explore.export: fields with commas, quotes and line breaks are quoted per RFC 4180", () => {
		expect(
			csvLine(["plain", 'say "hi"', "a,b", "two\nlines", null, 3, true]),
		).toBe('plain,"say ""hi""","a,b","two\nlines",,3,true\r\n');
		expect(csvLine([" edge"])).toBe('" edge"\r\n');
		expect(csvLine(["Мляко 3%"])).toBe("Мляко 3%\r\n");
	});

	test("explore.export: money is written as decimal currency with its currency code apart", () => {
		expect(decimalMoney(145)).toBe("1.45");
		expect(decimalMoney(5)).toBe("0.05");
		expect(decimalMoney(100)).toBe("1.00");
		expect(decimalMoney(127.64)).toBe("1.2764");
		expect(decimalMoney(null)).toBeNull();
		expect(csvLine([decimalMoney(155), "GBP"])).toBe("1.55,GBP\r\n");
	});
});
