/**
 * ms-plp against one saved `/food/_data/api/fetch-plp` answer for the Milk
 * category at the Southbank Place Foodhall (fixtures/plp-SubCategory_48128163-p1.json,
 * captured 2026-12-21 through the local sidecar). No live request.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { photoUrl } from "#/lib/photo";
import { memoryArchive } from "#/server/collect/archive.server";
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
import { msPlp } from "./index.server";

const FIXTURES = join(import.meta.dir, "fixtures");
const saved = readFileSync(
	join(FIXTURES, "plp-SubCategory_48128163-p1.json"),
	"utf8",
);

const milk: ActiveType = {
	id: "id-semi-skimmed",
	slug: "semi-skimmed-milk-2-pints",
	nameEn: "semi-skimmed milk, 2 pints",
	nameBg: "",
	unit: "ml",
	bandMin: 500,
	bandMax: 2500,
	searchTermsEn: ["semi skimmed milk"],
	searchTermsBg: [],
};

const milkOnly = msPlp.settings.parse({
	storeId: "919",
	categories: [
		{
			id: "SubCategory_48128163",
			name: "Milk",
			typeSlug: "semi-skimmed-milk-2-pints",
		},
	],
});

async function collect(
	transport: TransportFn,
	settings = milkOnly,
	activeTypes = [milk],
) {
	const http = createSourceHttp({
		transport,
		maxRequests: 400,
		requestDelayMs: 0,
	});
	const out: Observation[] = [];
	const skipped: string[] = [];
	for await (const o of msPlp.collect({
		...parserContext(),
		http,
		settings,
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
	key: (req) => msPlp.fixtureKey(req),
});

function page(
	edit: (p: {
		productLists: Record<string, { id: string; price: string | null }[]>;
		pagination: { totalPages: number };
	}) => void,
): TransportFn {
	const body = JSON.parse(saved);
	edit(body);
	return async () => ({
		status: 200,
		headers: {},
		body: new TextEncoder().encode(JSON.stringify(body)),
	});
}

describe("ms-plp", () => {
	test("collect.uk-daily: ms-plp reads a category page with the Foodhall cookie", async () => {
		const seen: HttpRequest[] = [];
		const { stats } = await collect(async (req, signal) => {
			seen.push(req);
			return fixtures(req, signal);
		});
		expect(stats.requests).toBe(1);
		const [req] = seen;
		expect(req?.url).toBe(
			"https://www.marksandspencer.com/food/_data/api/fetch-plp?categoryId=SubCategory_48128163&page=1",
		);
		expect(req?.cookies).toEqual({
			MS_FOOD_STORE: encodeURIComponent(
				'{"id":"919","name":"SOUTHBANK PLACE"}',
			),
		});
	});

	test("collect.uk-daily: ms-plp gives each priced Product a Shelf price and the type hint from the category map", async () => {
		const { out, skipped } = await collect(fixtures);
		expect(skipped).toEqual([]);
		// 36 ranged Products have a price; the 31 the Foodhall does not stock have none.
		expect(out).toHaveLength(36);
		const twoPints = out.find((o) => o.product.code === "21098314");
		expect(twoPints).toMatchObject({
			product: { name: "Semi-Skimmed Milk 2 Pints", sizeText: "1.136 l" },
			storeKey: null,
			kind: "shelf",
			amountMinor: 125,
			typeHint: { productTypeId: "id-semi-skimmed", fixed: false },
		});
		expect(twoPints?.product.brand).toBeUndefined();
		const pint = out.find((o) => o.product.code === "21097169");
		expect(pint?.amountMinor).toBe(85);
		const cornish = out.find((o) => o.product.code === "60131108");
		expect(cornish?.typeHint).toEqual({
			productTypeId: "id-semi-skimmed",
			fixed: false,
		});
	});

	test("collect.uk-daily: ms-plp gives no type hint when the category names none or its type is not active", async () => {
		const plain = msPlp.settings.parse({
			categories: [{ id: "SubCategory_48128163", name: "Milk" }],
		});
		const { out } = await collect(fixtures, plain);
		expect(out.every((o) => o.typeHint === undefined)).toBe(true);
		const { out: inactive } = await collect(fixtures, milkOnly, []);
		expect(inactive.every((o) => o.typeHint === undefined)).toBe(true);
	});

	test("collect.uk-daily: ms-plp reads two prices as a Promo price plus a Shelf price", async () => {
		const { out } = await collect(
			page((p) => {
				const item = p.productLists.ranged?.find((i) => i.id === "21098314");
				if (item) item.price = "£1.00 was £1.25";
			}),
		);
		expect(
			out
				.filter((o) => o.product.code === "21098314")
				.map((o) => [o.kind, o.amountMinor])
				.sort(),
		).toEqual([
			["promo", 100],
			["shelf", 125],
		]);
	});

	test("product.photo: ms-plp builds each Product's 320 px photo on M&S's image service from its imageUrl file name", async () => {
		const { out } = await collect(fixtures);
		const twoPints = out.find((o) => o.product.code === "21098314");
		expect(twoPints?.product.imageUrl).toBe(
			"https://assets.digitalcontent.marksandspencer.app/image/upload/w_320,q_auto,c_fill,f_auto/fc188b10deee7480e1d6593365def984.jpg",
		);
		expect(out).toHaveLength(36);
		for (const o of out) {
			expect(o.product.imageUrl).toBeDefined();
			expect(photoUrl(o.product.imageUrl)).toBe(o.product.imageUrl ?? null);
		}
	});

	test("product.photo: ms-plp keeps the price of a Product whose imageUrl is missing, broken or not a file name", async () => {
		const edits: Record<string, unknown> = {
			"21098314": undefined,
			"21097169": 42,
			"60131108": "../../evil.jpg",
		};
		const { out, skipped } = await collect(
			page((p) => {
				for (const item of p.productLists.ranged ?? []) {
					if (!(item.id in edits)) continue;
					const target = item as { imageUrl?: unknown };
					const value = edits[item.id];
					if (value === undefined) delete target.imageUrl;
					else target.imageUrl = value;
				}
			}),
		);
		expect(skipped).toEqual([]);
		expect(out).toHaveLength(36);
		for (const code of Object.keys(edits)) {
			const o = out.find((x) => x.product.code === code);
			expect(o?.kind).toBe("shelf");
			expect(o?.product.imageUrl).toBeUndefined();
		}
	});

	test("collect.one-attempt-per-run: ms-plp pages to totalPages, at most maxPages", async () => {
		const pages: string[] = [];
		const body = JSON.parse(saved);
		body.pagination.totalPages = 9;
		await collect(async (req) => {
			pages.push(new URL(req.url).searchParams.get("page") ?? "");
			return {
				status: 200,
				headers: {},
				body: new TextEncoder().encode(JSON.stringify(body)),
			};
		});
		expect(pages).toEqual(["1", "2", "3", "4", "5"]);
	});

	test("ms-plp settings default to the Southbank Place Foodhall and the Dairy categories", () => {
		const s = msPlp.settings.parse({ storeId: "919" });
		expect(s.storeName).toBe("SOUTHBANK PLACE");
		expect(s.categories.map((c) => c.name)).toEqual([
			"Butter",
			"Cheese",
			"Cream",
			"Milk",
			"Milk Alternatives",
			"Yogurt",
		]);
		expect(msPlp.transport).toBe("impersonate");
		expect(msPlp.coverage).toBe("partial");
	});

	test("collect.uk-daily: ms-plp skips and counts a category that answers 404, and goes on", async () => {
		const { out, skipped } = await collect(
			fixtures,
			msPlp.settings.parse({
				categories: [
					{ id: "SubCategory_1", name: "Gone" },
					{ id: "SubCategory_48128163", name: "Milk" },
				],
			}),
		);
		expect(skipped).toEqual(["category SubCategory_1 page 1 answered 404"]);
		expect(out).toHaveLength(36);
	});

	test("ms-plp fails the run on an answer with no product lists", async () => {
		await expect(
			collect(async () => ({
				status: 200,
				headers: {},
				body: new TextEncoder().encode("{}"),
			})),
		).rejects.toThrow();
	});
});
