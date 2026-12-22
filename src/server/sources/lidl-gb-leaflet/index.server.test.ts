/**
 * lidl-gb-leaflet against the saved leaflet overview and one saved
 * `/pdf/pages` answer (fixtures/, captured 2026-12-21; see fixtures/README.md),
 * with a fake claude-agent-service. No live request and no real Claude call.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createClaudeClient } from "#/server/claude/client.server";
import { memoryArchive } from "#/server/collect/archive.server";
import { SourceBlocked } from "#/server/collect/errors.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import type { HttpRequest, Observation } from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import {
	type ChatRequest,
	type FakeClaude,
	startFakeClaude,
	userMessage,
} from "#/test/fake-claude.server";
import { createLidlGbLeaflet } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");
const WEEK_24 = "01a27fb5-957e-73cf-ae87-b61d30c04143";
const WEEK_17 = "01a2580e-b0f2-77c5-ab59-11d6c5cbfe46";
const SIDECAR = "http://127.0.0.1:8081";

let claude: FakeClaude;
beforeAll(() => {
	claude = startFakeClaude();
});
afterAll(() => claude.stop());

/** The text parts of a request's user message. */
function texts(req: ChatRequest): string[] {
	const content = userMessage(req);
	if (!Array.isArray(content)) return [String(content)];
	return content
		.filter((p): p is { type: "text"; text: string } => p?.type === "text")
		.map((p) => p.text);
}

/** Answers each page with one offer named after the first product it shows. */
function answerByPage(req: ChatRequest): string {
	const page = texts(req).join("\n");
	if (page.includes("Sweet Potatoes"))
		return JSON.stringify({
			offers: [
				{
					name: "Sweet Potatoes 1kg",
					price: 0.89,
					was_price: 1.19,
					unit_text: "1kg",
					valid_from: "2026-12-27",
					valid_to: "2027-01-06",
					lidl_plus: true,
				},
			],
		});
	if (page.includes("Samosas"))
		return JSON.stringify({
			offers: [
				{
					name: "DELUXE Samosas",
					price: 3.99,
					was_price: null,
					unit_text: "240g",
					valid_from: null,
					valid_to: null,
				},
			],
		});
	return '{"offers": []}';
}

const leaflet = () =>
	createLidlGbLeaflet({
		sidecarUrl: () => SIDECAR,
	});

async function collect(opts: {
	forDate: string;
	transport?: TransportFn;
	archive?: ReturnType<typeof memoryArchive>;
}) {
	const adapter = leaflet();
	const seen: HttpRequest[] = [];
	const fixtures = fixtureTransport({
		dir: FIXTURES,
		key: (req) => adapter.fixtureKey(req),
	});
	const transport = opts.transport ?? fixtures;
	const http = createSourceHttp({
		transport: async (req, signal) => {
			seen.push(req);
			return transport(req, signal);
		},
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const archive = opts.archive ?? memoryArchive();
	const out: Observation[] = [];
	const skipped: string[] = [];
	for await (const o of adapter.collect({
		...parserContext(createClaudeClient(claude.settings)),
		http,
		settings: adapter.settings.parse({}),
		forDate: opts.forDate,
		activeTypes: [],
		archive,
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		out.push(o);
	return { out, skipped, seen, archive };
}

function storedOffers(flyerId: string): [string, Uint8Array] {
	return [
		`leaflets/lidl-gb/${flyerId}.offers.json`,
		new TextEncoder().encode(
			JSON.stringify({
				flyerId,
				offers: [
					{
						name: "Milbona Semi Skimmed Milk 2.272L",
						price: 1.45,
						was_price: null,
						unit_text: "2.272L",
						valid_from: null,
						valid_to: null,
					},
				],
			}),
		),
	];
}

describe("lidl-gb-leaflet", () => {
	test("collect.lidl-both-countries: lidl-gb-leaflet archives a new flyer, sends each page's text to leaflet.offers and writes Prices to the leaflet end date", async () => {
		claude.requests.length = 0;
		claude.answer = answerByPage;
		const { out, seen, archive, skipped } = await collect({
			forDate: "2026-12-24",
		});
		expect(skipped).toEqual([]);
		// The overview, then one /pdf/pages call for the one new flyer.
		expect(seen.map((r) => new URL(r.url).pathname)).toEqual([
			"/v4/overview",
			"/pdf/pages",
		]);
		expect(JSON.parse(seen[1]?.body ?? "{}")).toMatchObject({
			url: `https://assets.leaflets.schwarz/leaflets/pdfs/${WEEK_24}/24-12-30-12-Lidl-Weekly-01.pdf`,
			egress: "direct",
		});
		const pdf = archive.store.get(`leaflets/lidl-gb/${WEEK_24}.pdf`);
		expect(new TextDecoder().decode(pdf?.slice(0, 5))).toBe("%PDF-");
		expect(archive.lastKey()).toBe(`leaflets/lidl-gb/${WEEK_24}.pdf`);
		// One leaflet.offers call per page, with the page text and the dates.
		expect(claude.requests).toHaveLength(3);
		for (const req of claude.requests) {
			expect(req.body.model).toBe("haiku");
			expect(req.body.no_tools).toBe(true);
			expect(texts(req).join("\n")).toContain('"valid_to":"2026-12-30"');
		}
		expect(texts(claude.requests[0] as ChatRequest).join("\n")).toContain(
			"Samosas",
		);
		// The Samosas offer has no dates of its own: the leaflet's dates.
		const samosas = out.filter((o) => o.product.name === "DELUXE Samosas");
		expect(samosas.map((o) => [o.kind, o.amountMinor])).toEqual([
			["shelf", 399],
		]);
		expect(samosas[0]?.validFrom).toBe("2026-12-24");
		expect(samosas[0]?.validTo).toBe("2026-12-30");
		expect(samosas[0]?.storeKey).toBeNull();
		expect(samosas[0]?.product.sizeText).toBe("240g");
		// A Lidl Plus offer is a Card price plus the regular Shelf price.
		const potatoes = out.filter((o) => o.product.name === "Sweet Potatoes 1kg");
		expect(potatoes.map((o) => [o.kind, o.amountMinor]).sort()).toEqual([
			["card", 89],
			["shelf", 119],
		]);
		expect(potatoes[0]?.validTo).toBe("2027-01-06");
		// The offers are kept beside the PDF for the days after.
		expect(archive.store.has(`leaflets/lidl-gb/${WEEK_24}.offers.json`)).toBe(
			true,
		);
	});

	test("collect.lidl-both-countries: lidl-gb-leaflet with no new flyer yields the offers of the flyers still valid", async () => {
		claude.requests.length = 0;
		const archive = memoryArchive(new Map([storedOffers(WEEK_24)]));
		const { out, seen } = await collect({ forDate: "2026-12-24", archive });
		expect(seen).toHaveLength(1);
		expect(claude.requests).toHaveLength(0);
		expect(out.map((o) => [o.product.name, o.kind, o.amountMinor])).toEqual([
			["Milbona Semi Skimmed Milk 2.272L", "shelf", 145],
		]);
		// The overview's dates for the flyer, not the day it was read.
		expect(out[0]?.validFrom).toBe("2026-12-24");
		expect(out[0]?.validTo).toBe("2026-12-30");
	});

	test("collect.lidl-both-countries: lidl-gb-leaflet reads one flyer per week, the first listed, and skips the magazines", async () => {
		claude.requests.length = 0;
		claude.answer = answerByPage;
		const archive = memoryArchive(new Map([storedOffers(WEEK_17)]));
		const { out, seen } = await collect({ forDate: "2026-12-21", archive });
		// Week 17/12 comes from the archive; week 24/12 is read.
		expect(seen.map((r) => new URL(r.url).pathname)).toEqual([
			"/v4/overview",
			"/pdf/pages",
		]);
		const names = new Set(out.map((o) => o.product.name));
		expect(names).toEqual(
			new Set([
				"Milbona Semi Skimmed Milk 2.272L",
				"DELUXE Samosas",
				"Sweet Potatoes 1kg",
			]),
		);
	});

	test("collect.lidl-both-countries: lidl-gb-leaflet skips and counts a flyer the sidecar cannot read, and reads the rest", async () => {
		claude.requests.length = 0;
		claude.answer = answerByPage;
		// Week 17/12 has no saved /pdf/pages answer, so the sidecar call answers 404.
		const { out, seen, skipped, archive } = await collect({
			forDate: "2026-12-21",
		});
		expect(seen.map((r) => new URL(r.url).pathname)).toEqual([
			"/v4/overview",
			"/pdf/pages",
			"/pdf/pages",
		]);
		expect(skipped).toEqual([`flyer ${WEEK_17}: sidecar answered 404`]);
		expect(archive.store.has(`leaflets/lidl-gb/${WEEK_17}.offers.json`)).toBe(
			false,
		);
		expect(new Set(out.map((o) => o.product.name))).toEqual(
			new Set(["DELUXE Samosas", "Sweet Potatoes 1kg"]),
		);
	});

	test("collect.lidl-both-countries: lidl-gb-leaflet sends a page with no text layer as a JPEG", async () => {
		claude.requests.length = 0;
		claude.answer = () => '{"offers": []}';
		const adapter = leaflet();
		const fixtures = fixtureTransport({
			dir: FIXTURES,
			key: (req) => adapter.fixtureKey(req),
		});
		await collect({
			forDate: "2026-12-24",
			transport: async (req, signal) => {
				if (new URL(req.url).pathname !== "/pdf/pages")
					return fixtures(req, signal);
				return {
					status: 200,
					headers: {},
					body: new TextEncoder().encode(
						JSON.stringify({
							status: 200,
							sha256: "x",
							pdf_base64: Buffer.from("%PDF-1.4 stand-in").toString("base64"),
							pages: [{ index: 0, text: "  ", jpeg_base64: "/9j/AAAA" }],
						}),
					),
				};
			},
		});
		expect(claude.requests).toHaveLength(1);
		const content = userMessage(claude.requests[0] as ChatRequest);
		expect(content).toContainEqual({
			type: "image_url",
			image_url: { url: "data:image/jpeg;base64,/9j/AAAA" },
		});
	});

	test("collect.one-attempt-per-run: lidl-gb-leaflet stops when the PDF host answers 403", async () => {
		const adapter = leaflet();
		const fixtures = fixtureTransport({
			dir: FIXTURES,
			key: (req) => adapter.fixtureKey(req),
		});
		await expect(
			collect({
				forDate: "2026-12-24",
				transport: async (req, signal) => {
					if (new URL(req.url).pathname !== "/pdf/pages")
						return fixtures(req, signal);
					return {
						status: 200,
						headers: {},
						body: new TextEncoder().encode(
							JSON.stringify({
								status: 403,
								sha256: "x",
								pdf_base64: "",
								pages: [],
							}),
						),
					};
				},
			}),
		).rejects.toBeInstanceOf(SourceBlocked);
	});

	test("collect.lidl-both-countries: lidl-gb-leaflet yields nothing when every flyer has ended", async () => {
		const { out, seen } = await collect({ forDate: "2027-02-01" });
		expect(out).toEqual([]);
		expect(seen).toHaveLength(1);
	});

	test("product.photo: lidl-gb-leaflet gives no photo, as a leaflet offer has none, and asks for none", async () => {
		claude.requests.length = 0;
		claude.answer = answerByPage;
		const { out, seen } = await collect({ forDate: "2026-12-24" });
		expect(out.length).toBeGreaterThan(0);
		for (const o of out) expect(o.product.imageUrl).toBeUndefined();
		expect(seen.map((r) => new URL(r.url).pathname)).toEqual([
			"/v4/overview",
			"/pdf/pages",
		]);
	});

	test("lidl-gb-leaflet is a direct, partial Source", () => {
		const adapter = leaflet();
		expect(adapter.slug).toBe("lidl-gb-leaflet");
		expect(adapter.transport).toBe("direct");
		expect(adapter.coverage).toBe("partial");
	});
});
