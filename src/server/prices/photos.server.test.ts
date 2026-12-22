/**
 * The Product type's photo (explore.photos) against a real Postgres
 * (TEST_DATABASE_URL), with Products and Prices written straight into the
 * tables. The last test writes the day's index; the others run before it,
 * on the fallback that reads the Prices.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
	type SeededDatabase,
	seededTestDatabase,
	testAdminUrl,
} from "#/test/database.server";
import { price, product, productType } from "../db/schema.server";
import { chainIdBySlug, sourceIdBySlug } from "../db/seed.server";
import { refreshIndex } from "../explore/refresh.server";
import { typePhotos } from "./photos.server";

let database: SeededDatabase;
beforeAll(async () => {
	if (!testAdminUrl) return;
	database = await seededTestDatabase("photos_test");
});
afterAll(async () => {
	if (testAdminUrl) await database.drop();
});

const TODAY = "2026-12-21";
let count = 0;

async function newType() {
	count += 1;
	const [row] = await database.db
		.insert(productType)
		.values({
			slug: `photo-type-${count}`,
			nameEn: `photo type ${count}`,
			nameBg: `снимка ${count}`,
			unit: "ml",
			bandMin: 900,
			bandMax: 1100,
			origin: "seed",
		})
		.returning();
	if (!row) throw new Error("no type");
	return row;
}

async function newProduct(opts: {
	typeId: string;
	imageUrl: string | null;
	ml?: number;
	country?: "GB" | "BG";
	chain?: string;
	/** Pence; no Price when absent. */
	price?: number;
	/** A Price last seen long ago: stale. */
	stale?: boolean;
}) {
	count += 1;
	const country = opts.country ?? "GB";
	const [row] = await database.db
		.insert(product)
		.values({
			chainId: await chainIdBySlug(
				database.db,
				country,
				opts.chain ?? (country === "GB" ? "tesco" : "kaufland"),
			),
			code: `photo-${count}`,
			name: `Milk ${count}`,
			sizeQuantity: opts.ml ?? 1000,
			sizeUnit: "ml",
			productTypeId: opts.typeId,
			typeSource: "claude",
			imageUrl: opts.imageUrl,
		})
		.returning();
	if (!row) throw new Error("no product");
	if (opts.price !== undefined)
		await database.db.insert(price).values({
			productId: row.id,
			sourceId: await sourceIdBySlug(
				database.db,
				country === "GB" ? "tesco-xapi" : "ebag",
			),
			kind: "shelf",
			amountMinor: opts.price,
			seenFrom: "2026-11-01",
			lastSeenOn: opts.stale ? "2026-11-01" : TODAY,
		});
	return row;
}

const photoOf = async (
	typeId: string,
	country: "GB" | "BG" = "GB",
): Promise<string | null> => {
	const rows = await typePhotos(database.db, {
		country,
		ids: [typeId],
		day: TODAY,
	});
	return rows.find((r) => r.id === typeId)?.imageUrl ?? null;
};

describe.skipIf(!testAdminUrl)("typePhotos", () => {
	test("explore.photos: a Product type shows the photo of its cheapest fresh Product", async () => {
		const type = await newType();
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/dear.jpg",
			price: 200,
		});
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/cheap.jpg",
			price: 90,
		});
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/stale-cheapest.jpg",
			price: 10,
			stale: true,
		});
		expect(await photoOf(type.id)).toBe("https://cdn.test/cheap.jpg");
	});

	test("explore.photos: the cheapest is by unit price, and a Product with no photo is passed over", async () => {
		const type = await newType();
		// 150p for 1100 ml is cheaper per litre than 140p for 900 ml.
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/small.jpg",
			ml: 900,
			price: 140,
		});
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/big.jpg",
			ml: 1100,
			price: 150,
		});
		await newProduct({ typeId: type.id, imageUrl: null, price: 50 });
		expect(await photoOf(type.id)).toBe("https://cdn.test/big.jpg");
	});

	test("explore.photos: with no fresh Product that has a photo, any Product of the type with one is used", async () => {
		const type = await newType();
		await newProduct({ typeId: type.id, imageUrl: null, price: 100 });
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/unpriced.jpg",
		});
		expect(await photoOf(type.id)).toBe("https://cdn.test/unpriced.jpg");
	});

	test("explore.photos: a type with no photo at all has none, and another Country's Products do not count", async () => {
		const type = await newType();
		await newProduct({ typeId: type.id, imageUrl: null, price: 100 });
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/bg-only.jpg",
			country: "BG",
			price: 100,
		});
		expect(await photoOf(type.id, "GB")).toBeNull();
		expect(await photoOf(type.id, "BG")).toBe("https://cdn.test/bg-only.jpg");
	});

	test("explore.photos: types can be asked for by slug", async () => {
		const type = await newType();
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/slug.jpg",
			price: 100,
		});
		const rows = await typePhotos(database.db, {
			country: "GB",
			slugs: [type.slug],
			day: TODAY,
		});
		expect(rows).toEqual([
			{ id: type.id, slug: type.slug, imageUrl: "https://cdn.test/slug.jpg" },
		]);
	});

	test("explore.photos: with the day's index written, a type shows the photo of the cheapest Chain's best Product that has one", async () => {
		const type = await newType();
		// Asda's best is the cheapest, but it has no photo.
		await newProduct({
			typeId: type.id,
			imageUrl: null,
			chain: "asda",
			price: 50,
		});
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/index-dear.jpg",
			chain: "sainsburys",
			price: 200,
		});
		await newProduct({
			typeId: type.id,
			imageUrl: "https://cdn.test/index-cheap.jpg",
			price: 90,
		});
		await refreshIndex(database.db, "GB", TODAY);
		expect(await photoOf(type.id)).toBe("https://cdn.test/index-cheap.jpg");
		// A type the index has no photo for still finds one.
		const unindexed = await newType();
		await newProduct({
			typeId: unindexed.id,
			imageUrl: "https://cdn.test/after-index.jpg",
			price: 100,
		});
		expect(await photoOf(unindexed.id)).toBe(
			"https://cdn.test/after-index.jpg",
		);
	});
});
