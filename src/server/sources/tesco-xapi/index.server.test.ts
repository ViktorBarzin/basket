/**
 * tesco-xapi against one saved xapi.tesco.com `search` answer for "mature
 * cheddar" (fixtures/search-mature-cheddar.json, captured 2026-12-22 through
 * curl_cffi with the sidecar's Chrome fingerprint). No live request: the fixture transport answers.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { photoUrl } from "#/lib/photo";
import { memoryArchive } from "#/server/collect/archive.server";
import { ParseError } from "#/server/collect/errors.server";
import { fixtureTransport } from "#/server/collect/fixture-transport.server";
import {
	createSourceHttp,
	type TransportFn,
} from "#/server/collect/http.server";
import type {
	ActiveType,
	HttpRequest,
	Observation,
} from "#/server/sources/types.server";
import { parserContext } from "#/test/collect-context.server";
import { tescoXapi } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");
const saved = readFileSync(
	join(FIXTURES, "search-mature-cheddar.json"),
	"utf8",
);

function type(slug: string, terms: string[]): ActiveType {
	return {
		id: `id-${slug}`,
		slug,
		nameEn: slug,
		nameBg: slug,
		unit: "g",
		bandMin: 300,
		bandMax: 500,
		searchTermsEn: terms,
		searchTermsBg: [],
	};
}

const cheddar = type("mature-cheddar-400g", ["mature cheddar"]);

async function collect(transport: TransportFn, activeTypes = [cheddar]) {
	const http = createSourceHttp({
		transport,
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const out: Observation[] = [];
	const skipped: string[] = [];
	for await (const o of tescoXapi.collect({
		...parserContext(),
		http,
		settings: tescoXapi.settings.parse({}),
		forDate: "2026-12-21",
		activeTypes,
		archive: memoryArchive(),
		signal: new AbortController().signal,
		skip: (reason) => skipped.push(reason),
	}))
		out.push(o);
	return { out, skipped, stats: http.stats() };
}

const fixtures = fixtureTransport({
	dir: FIXTURES,
	key: (req) => tescoXapi.fixtureKey(req),
});

function answer(body: string): TransportFn {
	return async () => ({
		status: 200,
		headers: { "content-type": "application/json" },
		body: new TextEncoder().encode(body),
	});
}

function prices(out: Observation[], code: string): [string, number][] {
	return out
		.filter((o) => o.product.code === code)
		.map((o): [string, number] => [o.kind, o.amountMinor])
		.sort();
}

describe("tesco-xapi", () => {
	test("collect.uk-daily: tesco-xapi sends one GraphQL search per active type with the public key", async () => {
		const seen: HttpRequest[] = [];
		const { stats } = await collect(async (req, signal) => {
			seen.push(req);
			return fixtures(req, signal);
		});
		expect(stats.requests).toBe(1);
		const [req] = seen;
		expect(req?.url).toBe("https://xapi.tesco.com/");
		expect(req?.method).toBe("POST");
		expect(req?.headers).toMatchObject({
			"x-apikey": "TvOSZJHlEk0pjniDGQFAc9Q59WGAR4dA",
			language: "en-GB",
			region: "UK",
		});
		const body = JSON.parse(req?.body ?? "[]") as {
			operationName: string;
			variables: { query: string; count: number };
		}[];
		expect(body).toHaveLength(1);
		expect(body[0]?.operationName).toBe("Search");
		expect(body[0]?.variables).toMatchObject({
			query: "mature cheddar",
			count: 24,
		});
	});

	test("collect.uk-daily: tesco-xapi parses Products, sizes and Shelf prices", async () => {
		const { out, skipped } = await collect(fixtures);
		expect(skipped).toEqual([]);
		const codes = new Set(out.map((o) => o.product.code));
		expect(codes.size).toBe(24);
		const [tesco400] = out.filter((o) => o.product.code === "305977270");
		expect(tesco400?.product).toMatchObject({
			name: "Tesco Mature Cheddar 400G",
			brand: "TESCO",
			ean: "5057753909536",
		});
		expect(tesco400?.storeKey).toBeNull();
		expect(prices(out, "305977270")).toEqual([["shelf", 320]]);
	});

	test("price.card-needs-card: tesco-xapi a Clubcard Price is a Card price", async () => {
		const { out } = await collect(fixtures);
		expect(prices(out, "277925449")).toEqual([
			["card", 375],
			["shelf", 545],
		]);
		const card = out.find(
			(o) => o.product.code === "277925449" && o.kind === "card",
		);
		expect(card?.validFrom).toBe("2026-12-09");
		// endDate 2027-01-01T00:00:00Z is the first moment after the offer.
		expect(card?.validTo).toBe("2026-12-31");
	});

	test("price.card-needs-card: tesco-xapi leaves out a multi-buy Clubcard Price", async () => {
		const { out } = await collect(fixtures);
		expect(prices(out, "253704206")).toEqual([["shelf", 270]]);
	});

	test("collect.uk-daily: tesco-xapi reads a promotion with a before-discount price as a Promo price plus a Shelf price", async () => {
		const page = JSON.parse(saved) as {
			data: {
				search: {
					results: { node: { tpnc: string; promotions: unknown[] } }[];
				};
			};
		}[];
		const node = page[0]?.data.search.results.find(
			(r) => r.node.tpnc === "305977270",
		)?.node;
		if (!node) throw new Error("no node");
		node.promotions = [
			{
				id: "1",
				promotionType: null,
				startDate: "2026-12-15T00:00:00Z",
				endDate: "2026-12-29T00:00:00Z",
				description: "Was £4.00 Now £3.20",
				unitSellingInfo: null,
				price: { beforeDiscount: 4, afterDiscount: 3.2 },
				attributes: [],
			},
		];
		const { out } = await collect(answer(JSON.stringify(page)));
		expect(prices(out, "305977270")).toEqual([
			["promo", 320],
			["shelf", 400],
		]);
		const promo = out.find(
			(o) => o.product.code === "305977270" && o.kind === "promo",
		);
		expect(promo?.validFrom).toBe("2026-12-15");
		expect(promo?.validTo).toBe("2026-12-28");
	});

	test("collect.one-attempt-per-run: tesco-xapi asks once per type, skips a type with no terms and yields a Product once", async () => {
		const queries: string[] = [];
		const { out, stats } = await collect(
			async (req, signal) => {
				const [op] = JSON.parse(req.body ?? "[]") as {
					variables: { query: string };
				}[];
				queries.push(op?.variables.query ?? "");
				return fixtures(
					{
						...req,
						body: req.body?.replace(
							op?.variables.query ?? "",
							"mature cheddar",
						),
					},
					signal,
				);
			},
			[
				cheddar,
				type("no-terms", []),
				type("extra-mature-cheddar", ["extra mature cheddar"]),
			],
		);
		expect(queries).toEqual(["mature cheddar", "extra mature cheddar"]);
		expect(stats.requests).toBe(2);
		expect(out.filter((o) => o.product.code === "305977270")).toHaveLength(1);
	});

	test("collect.uk-daily: tesco-xapi skips and counts a search that answers 404, and goes on", async () => {
		const { out, skipped, stats } = await collect(fixtures, [
			type("baked-beans-415g", ["baked beans"]),
			cheddar,
		]);
		expect(stats.requests).toBe(2);
		expect(skipped).toEqual(['search "baked beans" answered 404']);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(24);
	});

	test("product.photo: tesco-xapi asks for defaultImageUrl and gives each Product the 225 px photo tesco.com shows", async () => {
		const seen: HttpRequest[] = [];
		const { out } = await collect(async (req, signal) => {
			seen.push(req);
			return fixtures(req, signal);
		});
		const [op] = JSON.parse(seen[0]?.body ?? "[]") as { query: string }[];
		expect(op?.query).toContain("defaultImageUrl");
		const [tesco400] = out.filter((o) => o.product.code === "305977270");
		expect(tesco400?.product.imageUrl).toBe(
			"https://digitalcontent.api.tesco.com/v2/media/ghs/1ee763e9-3744-43ed-9442-9463050a023a/c4dd5c97-f0c3-4158-896c-10ec7d81c7d1_574503375.jpeg?h=225&w=225",
		);
		expect(out.length).toBeGreaterThan(0);
		for (const o of out) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: tesco-xapi keeps the prices of a Product whose photo is missing, broken, not https or the no-image picture", async () => {
		const page = JSON.parse(saved) as {
			data: {
				search: {
					results: { node: { tpnc: string; defaultImageUrl?: unknown } }[];
				};
			};
		}[];
		const nodes = page[0]?.data.search.results.map((r) => r.node) ?? [];
		const set = (tpnc: string, value: unknown) => {
			const node = nodes.find((n) => n.tpnc === tpnc);
			if (!node) throw new Error(`no node ${tpnc}`);
			if (value === undefined) delete node.defaultImageUrl;
			else node.defaultImageUrl = value;
		};
		set("305977270", undefined);
		set("309173667", 42);
		set("277925449", "http://digitalcontent.api.tesco.com/v2/media/ghs/x.jpeg");
		set(
			"293257410",
			"https://digitalcontent.api.tesco.com/v2/media/ghs-mktg/b0b04216-fa73-466d-a9d7-c9fcfa1ce9b3/no-image.jpeg",
		);
		const { out, skipped } = await collect(answer(JSON.stringify(page)));
		expect(skipped).toEqual([]);
		expect(new Set(out.map((o) => o.product.code)).size).toBe(24);
		expect(prices(out, "305977270")).toEqual([["shelf", 320]]);
		expect(prices(out, "277925449")).toEqual([
			["card", 375],
			["shelf", 545],
		]);
		for (const code of ["305977270", "309173667", "277925449", "293257410"]) {
			const [first] = out.filter((o) => o.product.code === code);
			expect(first?.product.imageUrl).toBeUndefined();
		}
	});

	test("tesco-xapi fails the run on a GraphQL error answer", async () => {
		await expect(
			collect(answer('[{"errors":[{"message":"Cannot query field"}]}]')),
		).rejects.toBeInstanceOf(ParseError);
	});

	test("tesco-xapi runs over the sidecar with partial coverage", () => {
		expect(tescoXapi.transport).toBe("impersonate");
		expect(tescoXapi.coverage).toBe("partial");
	});
});
