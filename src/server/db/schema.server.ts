/**
 * The app's Drizzle schema: the identity tables from @viktorbarzin/auth plus
 * this app's own tables. `bun run db:generate` writes migrations to drizzle/.
 * Migrations are additive (expand, then contract in a later release), so the
 * previous image stays a working rollback.
 *
 * The price tables follow specs/001-prices/data-model.md, the canonical model
 * for Country, Chain, Store, Source, Run, Product, Product type and Price.
 * Money is in minor units (pence, euro cents). Dates are calendar dates in
 * the Country's time zone, kept as ISO strings (`mode: "string"`).
 */
import { type SQL, sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	boolean,
	check,
	customType,
	date,
	index,
	integer,
	numeric,
	pgEnum,
	pgTable,
	pgView,
	primaryKey,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

export * from "@viktorbarzin/auth/schema";

/**
 * jsonb that Postgres sees as JSON. Drizzle's own `jsonb` on bun-sql sends
 * the value already stringified, and Bun encodes that string again, so
 * Postgres stores a JSON string instead of an object; SQL such as
 * `row_to_json` or `->>` then reads the wrong thing. This type sends JSON
 * text and casts it in SQL (`::text::jsonb`), so Bun does not encode it.
 */
const jsonb = customType<{ data: unknown; driverData: unknown }>({
	dataType: () => "jsonb",
	toDriver: (value) => sql`${JSON.stringify(value)}::text::jsonb`,
	fromDriver: (value) => value,
});

const createdAt = () =>
	timestamp("created_at", { withTimezone: true, mode: "date" })
		.defaultNow()
		.notNull();

export const sourceKind = pgEnum("source_kind", [
	"in_store",
	"online",
	"leaflet",
	"receipt",
]);
export const sourceCoverage = pgEnum("source_coverage", [
	"snapshot",
	"partial",
]);
export const sourceTransport = pgEnum("source_transport", [
	"direct",
	"impersonate",
	"browser",
	"none",
]);
export const sourceEgress = pgEnum("source_egress", ["direct", "london"]);
export const runOutcome = pgEnum("run_outcome", [
	"running",
	"ok",
	"empty",
	"blocked",
	"failed",
]);
export const sizeUnit = pgEnum("size_unit", ["g", "ml", "piece"]);
export const typeSource = pgEnum("type_source", ["rule", "claude", "shopper"]);
export const typeOrigin = pgEnum("type_origin", ["seed", "claude", "shopper"]);
export const priceKind = pgEnum("price_kind", ["shelf", "promo", "card"]);

export const country = pgTable("country", {
	/** `GB` or `BG`. */
	code: text("code").primaryKey(),
	/** `GBP` or `EUR`. */
	currency: text("currency").notNull(),
	/** `Europe/London` or `Europe/Sofia`. */
	timeZone: text("time_zone").notNull(),
});

export const chain = pgTable(
	"chain",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		countryCode: text("country_code")
			.notNull()
			.references(() => country.code),
		slug: text("slug").notNull(),
		name: text("name").notNull(),
		/** Null when the Chain has no Card price. */
		loyaltyCardName: text("loyalty_card_name"),
		/** ЕИК of the company in the gov file name. */
		kzpEik: text("kzp_eik").unique(),
	},
	(t) => [unique("chain_country_slug_unique").on(t.countryCode, t.slug)],
);

export const store = pgTable(
	"store",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		chainId: uuid("chain_id")
			.notNull()
			.references(() => chain.id),
		name: text("name").notNull(),
		/** Gov file: the full `Търговски обект` string. A rename is a new Store. */
		externalKey: text("external_key"),
		/** EKATTE code (BG). */
		settlementCode: text("settlement_code"),
		city: text("city").notNull(),
		address: text("address"),
		/** The Shopper who added it (UK Stores come from Shoppers). */
		addedBySub: text("added_by_sub"),
		createdAt: createdAt(),
	},
	(t) => [
		unique("store_chain_external_key_unique").on(t.chainId, t.externalKey),
		index("store_settlement_idx").on(t.settlementCode),
	],
);

export const watchedSettlement = pgTable("watched_settlement", {
	/** EKATTE; `68134` (Sofia) is seeded. */
	settlementCode: text("settlement_code").primaryKey(),
	addedAt: timestamp("added_at", { withTimezone: true, mode: "date" })
		.defaultNow()
		.notNull(),
});

export const source = pgTable("source", {
	id: uuid("id").primaryKey().defaultRandom(),
	slug: text("slug").notNull().unique(),
	countryCode: text("country_code")
		.notNull()
		.references(() => country.code),
	/** Null for the gov file, which holds many Chains. */
	chainId: uuid("chain_id").references(() => chain.id),
	kind: sourceKind("kind").notNull(),
	coverage: sourceCoverage("coverage").notNull(),
	transport: sourceTransport("transport").notNull(),
	egress: sourceEgress("egress").notNull().default("direct"),
	/** False stops scheduling. */
	enabled: boolean("enabled").notNull().default(true),
	freshnessDays: integer("freshness_days").notNull().default(2),
	maxRequests: integer("max_requests").notNull().default(400),
	requestDelayMs: integer("request_delay_ms").notNull().default(1000),
	/** pg-boss cron in the Country's time zone; null: never scheduled. */
	schedule: text("schedule"),
	retiredOn: date("retired_on", { mode: "string" }),
	/** Source-specific constants, validated by the adapter's zod schema. */
	settings: jsonb("settings")
		.$type<Record<string, unknown>>()
		.notNull()
		.default(sql`'{}'::jsonb`),
});

export const run = pgTable(
	"run",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => source.id),
		/**
		 * Copied from the Source: a snapshot Source has at most one Run per
		 * day that did not end ok, which a retry replaces; an ok Run is kept.
		 */
		coverage: sourceCoverage("coverage").notNull(),
		forDate: date("for_date", { mode: "string" }).notNull(),
		startedAt: timestamp("started_at", { withTimezone: true, mode: "date" })
			.defaultNow()
			.notNull(),
		finishedAt: timestamp("finished_at", {
			withTimezone: true,
			mode: "date",
		}),
		outcome: runOutcome("outcome").notNull().default("running"),
		pricesSeen: integer("prices_seen").notNull().default(0),
		pricesChanged: integer("prices_changed").notNull().default(0),
		productsNew: integer("products_new").notNull().default(0),
		/** Items the adapter could not read, skipped one by one. */
		itemsSkipped: integer("items_skipped").notNull().default(0),
		/** `{"200": 180, "403": 1}`; `timeout` and `network` are keys too. */
		requestsByStatus: jsonb("requests_by_status")
			.$type<Record<string, number>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		stopStatus: integer("stop_status"),
		stopReason: text("stop_reason"),
		archiveKey: text("archive_key"),
	},
	(t) => [
		uniqueIndex("run_snapshot_day_open_unique")
			.on(t.sourceId, t.forDate)
			.where(sql`${t.coverage} = 'snapshot' and ${t.outcome} <> 'ok'`),
		index("run_source_started_idx").on(t.sourceId, t.startedAt),
	],
);

export const kzpFile = pgTable("kzp_file", {
	fileDate: date("file_date", { mode: "string" }).primaryKey(),
	/** `kzp/<date>.zip`. */
	archiveKey: text("archive_key").notNull(),
	bytes: bigint("bytes", { mode: "number" }).notNull(),
	sha256: text("sha256").notNull(),
	fetchedAt: timestamp("fetched_at", { withTimezone: true, mode: "date" })
		.defaultNow()
		.notNull(),
	loadedRunId: uuid("loaded_run_id").references(() => run.id),
});

/** The seeded `other` Category: every Product type without one lands here (004 R1). */
export const OTHER_CATEGORY_ID = "00000000-0000-4000-8000-000000000001";

/** A group of Product types shoppers think of together (004 data-model.md). Shared. */
export const category = pgTable("category", {
	/** Seeded rows have fixed ids (migration 0004). */
	id: uuid("id").primaryKey().defaultRandom(),
	slug: text("slug").notNull().unique(),
	nameEn: text("name_en").notNull(),
	nameBg: text("name_bg").notNull(),
	/** Grid row order. */
	sortOrder: integer("sort_order").notNull(),
	createdAt: createdAt(),
});

export const productType = pgTable(
	"product_type",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		slug: text("slug").notNull().unique(),
		nameEn: text("name_en").notNull(),
		nameBg: text("name_bg").notNull(),
		unit: sizeUnit("unit").notNull(),
		/** Size band in `unit`. */
		bandMin: numeric("band_min", { mode: "number" }).notNull(),
		bandMax: numeric("band_max", { mode: "number" }).notNull(),
		/** 1 to 101 for the seeded КЗП types. */
		kzpCategory: integer("kzp_category").unique(),
		searchTermsEn: text("search_terms_en")
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		searchTermsBg: text("search_terms_bg")
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		/** Always active for UK sources. */
		ukStaple: boolean("uk_staple").notNull().default(false),
		origin: typeOrigin("origin").notNull(),
		/** category.every-type-has-one: exactly one Category, `other` by default. */
		categoryId: uuid("category_id")
			.notNull()
			.default(OTHER_CATEGORY_ID)
			.references(() => category.id),
		createdAt: createdAt(),
	},
	(t) => [
		check("product_type_band_check", sql`${t.bandMin} <= ${t.bandMax}`),
		index("product_type_category_idx").on(t.categoryId),
	],
);

/** Audit of Category moves (category.every-type-has-one). Shared. */
export const categoryMove = pgTable(
	"category_move",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		productTypeId: uuid("product_type_id")
			.notNull()
			.references(() => productType.id),
		fromCategoryId: uuid("from_category_id")
			.notNull()
			.references(() => category.id),
		toCategoryId: uuid("to_category_id")
			.notNull()
			.references(() => category.id),
		/** Who moved it. */
		shopperSub: text("shopper_sub").notNull(),
		createdAt: createdAt(),
	},
	(t) => [
		check(
			"category_move_differs",
			sql`${t.fromCategoryId} <> ${t.toCategoryId}`,
		),
	],
);

export const product = pgTable(
	"product",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		chainId: uuid("chain_id")
			.notNull()
			.references(() => chain.id),
		/** The Chain's own code (gov file code, Tesco TPNB, Algolia objectID). */
		code: text("code").notNull(),
		name: text("name").notNull(),
		brand: text("brand"),
		/** In `size_unit`, per pack. */
		sizeQuantity: numeric("size_quantity", { mode: "number" }),
		/** Null: no unit price, left out of comparisons. */
		sizeUnit: sizeUnit("size_unit"),
		packCount: integer("pack_count").notNull().default(1),
		/**
		 * The size the origin Source's text gave at its last run. The run
		 * engine supersedes the Product only when this changes: `size_*` may
		 * hold a better reading from `types.assign`.
		 */
		sourceSize: jsonb("source_size").$type<{
			quantity: number;
			unit: "g" | "ml" | "piece";
			packCount: number;
		}>(),
		ean: text("ean"),
		/**
		 * The photo address the Source gives (product.photo): https only, at
		 * most 1,000 characters. The browser loads it from the Chain's own
		 * address; Basket never fetches it.
		 */
		imageUrl: text("image_url"),
		/**
		 * The Source that gave `image_url`. It and the origin Source may
		 * replace the photo; another Source only fills a missing one.
		 */
		imageSourceId: uuid("image_source_id").references(() => source.id),
		productTypeId: uuid("product_type_id").references(() => productType.id),
		/** `shopper` is never overwritten automatically. */
		typeSource: typeSource("type_source"),
		typeAssignedAt: timestamp("type_assigned_at", {
			withTimezone: true,
			mode: "date",
		}),
		/** Set when the same code appears with a new size. */
		supersededBy: uuid("superseded_by").references(
			(): AnyPgColumn => product.id,
		),
		/** The source's last product record, for re-parsing. */
		raw: jsonb("raw").$type<unknown>().notNull().default(sql`'{}'::jsonb`),
		firstSeenRunId: uuid("first_seen_run_id").references(() => run.id),
		createdAt: createdAt(),
	},
	(t) => [
		uniqueIndex("product_chain_code_current_unique")
			.on(t.chainId, t.code)
			.where(sql`${t.supersededBy} is null`),
		index("product_type_idx").on(t.productTypeId),
	],
);

export const typeCorrection = pgTable("type_correction", {
	id: uuid("id").primaryKey().defaultRandom(),
	productId: uuid("product_id")
		.notNull()
		.references(() => product.id),
	fromTypeId: uuid("from_type_id").references(() => productType.id),
	toTypeId: uuid("to_type_id")
		.notNull()
		.references(() => productType.id),
	/** Who moved it. */
	shopperSub: text("shopper_sub").notNull(),
	createdAt: createdAt(),
});

/** Treats a null `store_id` (the whole Chain) as one value in the open-row index. */
const anyStore: SQL = sql`coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid)`;

export const price = pgTable(
	"price",
	{
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		productId: uuid("product_id")
			.notNull()
			.references(() => product.id),
		/** Null: applies to every Store of the Chain (most online Prices). */
		storeId: uuid("store_id").references(() => store.id),
		sourceId: uuid("source_id")
			.notNull()
			.references(() => source.id),
		kind: priceKind("kind").notNull(),
		amountMinor: integer("amount_minor").notNull(),
		/** True for gov-file Promo prices (research R7). */
		mayIncludeCard: boolean("may_include_card").notNull().default(false),
		validFrom: date("valid_from", { mode: "string" }),
		validTo: date("valid_to", { mode: "string" }),
		/** First day this amount was seen. */
		seenFrom: date("seen_from", { mode: "string" }).notNull(),
		/** Last day before the amount changed or the Product left a snapshot. */
		seenTo: date("seen_to", { mode: "string" }),
		/** Partial sources only: last day seen. */
		lastSeenOn: date("last_seen_on", { mode: "string" }),
		/** Receipt Prices (002): the latest Receipt line that saw this amount. */
		receiptLineId: uuid("receipt_line_id"),
		/** The run that opened it. */
		runId: uuid("run_id").references(() => run.id),
	},
	(t) => [
		check("price_amount_positive", sql`${t.amountMinor} > 0`),
		uniqueIndex("price_open_row_unique")
			.on(t.productId, anyStore, t.sourceId, t.kind)
			.where(sql`${t.seenTo} is null`),
		index("price_history_idx").on(t.productId, t.seenFrom),
		index("price_source_open_idx")
			.on(t.sourceId)
			.where(sql`${t.seenTo} is null`),
		index("price_open_product_idx")
			.on(t.productId)
			.where(sql`${t.seenTo} is null`),
		index("price_seen_idx").on(t.seenFrom, t.seenTo),
	],
);

/**
 * Each Chain's best unit price per Product type, per Country and day, with
 * and without card prices (004 research R3). Derived: written only by
 * `index.refresh` from the `type_best` SQL function, never by hand.
 */
export const chainTypeBest = pgTable(
	"chain_type_best",
	{
		countryCode: text("country_code")
			.notNull()
			.references(() => country.code),
		/** In the Country's time zone. */
		day: date("day", { mode: "string" }).notNull(),
		chainId: uuid("chain_id")
			.notNull()
			.references(() => chain.id),
		productTypeId: uuid("product_type_id")
			.notNull()
			.references(() => productType.id),
		bestUnitNoCard: numeric("best_unit_no_card", {
			precision: 14,
			scale: 4,
			mode: "number",
		}),
		bestUnitWithCard: numeric("best_unit_with_card", {
			precision: 14,
			scale: 4,
			mode: "number",
		}),
		/** Set null when kzp.backfill replaces the Price; the next refresh fills it. */
		priceIdNoCard: bigint("price_id_no_card", { mode: "number" }).references(
			() => price.id,
			{ onDelete: "set null" },
		),
		priceIdWithCard: bigint("price_id_with_card", {
			mode: "number",
		}).references(() => price.id, { onDelete: "set null" }),
		productIdNoCard: uuid("product_id_no_card").references(() => product.id),
		productIdWithCard: uuid("product_id_with_card").references(
			() => product.id,
		),
		storeCount: integer("store_count").notNull(),
		computedAt: timestamp("computed_at", { withTimezone: true, mode: "date" })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		primaryKey({
			columns: [t.countryCode, t.day, t.chainId, t.productTypeId],
		}),
		check(
			"chain_type_best_has_value",
			sql`${t.bestUnitNoCard} is not null or ${t.bestUnitWithCard} is not null`,
		),
	],
);

/**
 * Each Product type's photo (explore.photos) per Country and day: the
 * Product whose photo the type shows. Written only by `index.refresh`, so
 * a read never ranks Prices.
 */
export const productTypePhoto = pgTable(
	"product_type_photo",
	{
		countryCode: text("country_code")
			.notNull()
			.references(() => country.code),
		/** In the Country's time zone. */
		day: date("day", { mode: "string" }).notNull(),
		productTypeId: uuid("product_type_id")
			.notNull()
			.references(() => productType.id),
		productId: uuid("product_id")
			.notNull()
			.references(() => product.id),
	},
	(t) => [primaryKey({ columns: [t.countryCode, t.day, t.productTypeId] })],
);

/** An agent's service account acting for one Shopper (agent.token-required). Per Shopper. */
export const agentLink = pgTable(
	"agent_link",
	{
		/** The service account's OIDC `sub`; one Shopper per agent. */
		agentSub: text("agent_sub").primaryKey(),
		/** The Shopper it acts for. */
		ownerSub: text("owner_sub").notNull(),
		agentUsername: text("agent_username").notNull(),
		createdAt: createdAt(),
		/** Moved at most once an hour. */
		lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }),
	},
	(t) => [index("agent_link_owner_idx").on(t.ownerSub)],
);

/** One-time codes a Shopper makes on /agents to link an agent. Per Shopper. */
export const agentLinkCode = pgTable(
	"agent_link_code",
	{
		/** SHA-256 of the 8-character code; the code itself is never stored. */
		codeHash: text("code_hash").primaryKey(),
		ownerSub: text("owner_sub").notNull(),
		expiresAt: timestamp("expires_at", {
			withTimezone: true,
			mode: "date",
		}).notNull(),
		usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
		usedBySub: text("used_by_sub"),
		createdAt: createdAt(),
	},
	(t) => [index("agent_link_code_owner_idx").on(t.ownerSub)],
);

/* Receipts and the Due list (specs/002-receipts/data-model.md). Per Shopper through `owner_sub`. */

export const language = pgEnum("language", ["en", "bg"]);
export const receiptStatus = pgEnum("receipt_status", [
	"uploading",
	"reading",
	"read",
	"unreadable",
	"failed",
	"confirmed",
	"duplicate",
]);
export const quantityUnit = pgEnum("quantity_unit", ["piece", "kg"]);
export const lineKind = pgEnum("line_kind", ["item", "discount", "deposit"]);
export const matchSource = pgEnum("match_source", [
	"claude",
	"shopper",
	"none",
]);
export const tripStatus = pgEnum("trip_status", ["open", "done"]);
export const dueAction = pgEnum("due_action", ["add", "remove"]);

/** One row per Shopper (shopper.language); 003 adds Split settings. */
export const shopperSettings = pgTable(
	"shopper_settings",
	{
		sub: text("sub").primaryKey(),
		language: language("language").notNull().default("en"),
		createdAt: createdAt(),
		/** N, the most Stores a Split may use (split.max-stores-setting). */
		maxStores: integer("max_stores").notNull().default(2),
	},
	(t) => [
		check(
			"shopper_settings_max_stores_check",
			sql`${t.maxStores} between 1 and 5`,
		),
	],
);

export const receipt = pgTable(
	"receipt",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		ownerSub: text("owner_sub").notNull(),
		status: receiptStatus("status").notNull().default("uploading"),
		chainId: uuid("chain_id").references(() => chain.id),
		/** Required to confirm. */
		storeId: uuid("store_id").references(() => store.id),
		/** The Store's Country, set on confirm. */
		countryCode: text("country_code").references(() => country.code),
		/** Required to confirm. */
		purchasedAt: timestamp("purchased_at", {
			withTimezone: true,
			mode: "date",
		}),
		/** As printed, in minor units. */
		totalMinor: integer("total_minor"),
		currency: text("currency"),
		receiptNumber: text("receipt_number"),
		/** Chain, minute, total and number (research R4); set on confirm. */
		fingerprint: text("fingerprint"),
		duplicateOf: uuid("duplicate_of").references((): AnyPgColumn => receipt.id),
		/** `[{where, reason}]` from the read (receipt.unreadable-said). */
		unreadable: jsonb("unreadable")
			.$type<{ where: string; reason: string }[]>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		/** The Store name and address as read, for picking or adding the Store. */
		readStore: jsonb("read_store").$type<{
			chain: string | null;
			name: string | null;
			address: string | null;
		}>(),
		/** The validated Claude answer, kept for re-checks. */
		readRaw: jsonb("read_raw").$type<unknown>(),
		readError: text("read_error"),
		createdAt: createdAt(),
		readAt: timestamp("read_at", { withTimezone: true, mode: "date" }),
		confirmedAt: timestamp("confirmed_at", {
			withTimezone: true,
			mode: "date",
		}),
	},
	(t) => [
		uniqueIndex("receipt_owner_fingerprint_confirmed_unique")
			.on(t.ownerSub, t.fingerprint)
			.where(sql`${t.status} = 'confirmed'`),
		index("receipt_owner_created_idx").on(t.ownerSub, t.createdAt),
	],
);

export const receiptTile = pgTable(
	"receipt_tile",
	{
		receiptId: uuid("receipt_id")
			.notNull()
			.references(() => receipt.id, { onDelete: "cascade" }),
		/** Order on the paper. */
		position: integer("position").notNull(),
		/** `receipts/<sub>/<receiptId>/<n>.jpg`. */
		objectKey: text("object_key").notNull(),
		sha256: text("sha256").notNull(),
		/** At most 5 MiB. */
		bytes: integer("bytes").notNull(),
	},
	(t) => [
		primaryKey({ columns: [t.receiptId, t.position] }),
		check(
			"receipt_tile_bytes_check",
			sql`${t.bytes} > 0 and ${t.bytes} <= 5242880`,
		),
	],
);

export const receiptLine = pgTable(
	"receipt_line",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		receiptId: uuid("receipt_id")
			.notNull()
			.references(() => receipt.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		/** The shop's wording. */
		name: text("name").notNull(),
		/** Weight in kg when `quantity_unit` is `kg`. */
		quantity: numeric("quantity", { mode: "number" }).notNull(),
		quantityUnit: quantityUnit("quantity_unit").notNull().default("piece"),
		/** As printed; negative for discounts. */
		amountMinor: integer("amount_minor").notNull(),
		kind: lineKind("kind").notNull().default("item"),
		/** Discount and deposit lines only: the item line they belong to. */
		adjustsLineId: uuid("adjusts_line_id").references(
			(): AnyPgColumn => receiptLine.id,
			{ onDelete: "set null" },
		),
		productId: uuid("product_id").references(() => product.id),
		/** Set when `product_id` is null (match.line-to-type). */
		productTypeId: uuid("product_type_id").references(() => productType.id),
		matchSource: matchSource("match_source").notNull().default("none"),
		/** The Price this line opened or confirmed. */
		priceId: bigint("price_id", { mode: "number" }).references(() => price.id),
		/** The Shopper changed a field. */
		edited: boolean("edited").notNull().default(false),
	},
	(t) => [
		check("receipt_line_quantity_check", sql`${t.quantity} > 0`),
		check(
			"receipt_line_adjusts_check",
			sql`${t.kind} <> 'item' or ${t.adjustsLineId} is null`,
		),
		index("receipt_line_receipt_idx").on(t.receiptId, t.position),
	],
);

export const trip = pgTable(
	"trip",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		ownerSub: text("owner_sub").notNull(),
		countryCode: text("country_code")
			.notNull()
			.references(() => country.code),
		tripDate: date("trip_date", { mode: "string" }).notNull(),
		status: tripStatus("status").notNull().default("open"),
		createdAt: createdAt(),
		doneAt: timestamp("done_at", { withTimezone: true, mode: "date" }),
	},
	(t) => [
		uniqueIndex("trip_owner_country_open_unique")
			.on(t.ownerSub, t.countryCode)
			.where(sql`${t.status} = 'open'`),
	],
);

export const dueEdit = pgTable(
	"due_edit",
	{
		tripId: uuid("trip_id")
			.notNull()
			.references(() => trip.id, { onDelete: "cascade" }),
		productTypeId: uuid("product_type_id")
			.notNull()
			.references(() => productType.id),
		action: dueAction("action").notNull(),
		/** For `add`. */
		quantity: integer("quantity"),
		createdAt: createdAt(),
	},
	(t) => [
		primaryKey({ columns: [t.tripId, t.productTypeId] }),
		check(
			"due_edit_quantity_check",
			sql`${t.quantity} is null or ${t.quantity} > 0`,
		),
	],
);

/* The Split (specs/003-split/data-model.md). Per Shopper through `owner_sub`. */

/** The Minimum saving per Country (split.min-saving-setting); no row: 500. */
export const shopperCountrySetting = pgTable(
	"shopper_country_setting",
	{
		ownerSub: text("owner_sub").notNull(),
		countryCode: text("country_code")
			.notNull()
			.references(() => country.code),
		minSavingMinor: integer("min_saving_minor").notNull().default(500),
	},
	(t) => [
		primaryKey({ columns: [t.ownerSub, t.countryCode] }),
		check(
			"shopper_country_setting_min_saving_check",
			sql`${t.minSavingMinor} >= 0`,
		),
	],
);

/** My stores (stores.pick-per-country); at most 20 per Country, kept in code. */
export const myStore = pgTable(
	"my_store",
	{
		ownerSub: text("owner_sub").notNull(),
		storeId: uuid("store_id")
			.notNull()
			.references(() => store.id),
		addedAt: timestamp("added_at", { withTimezone: true, mode: "date" })
			.defaultNow()
			.notNull(),
	},
	(t) => [primaryKey({ columns: [t.ownerSub, t.storeId] })],
);

/** A Chain whose Loyalty card the Shopper holds (stores.loyalty-cards). */
export const loyaltyCard = pgTable(
	"loyalty_card",
	{
		ownerSub: text("owner_sub").notNull(),
		chainId: uuid("chain_id")
			.notNull()
			.references(() => chain.id),
	},
	(t) => [primaryKey({ columns: [t.ownerSub, t.chainId] })],
);

/** A Pinned brand (split.pinned-brand): kept as typed, compared folded. */
export const pinnedBrand = pgTable(
	"pinned_brand",
	{
		ownerSub: text("owner_sub").notNull(),
		productTypeId: uuid("product_type_id")
			.notNull()
			.references(() => productType.id),
		brand: text("brand").notNull(),
	},
	(t) => [primaryKey({ columns: [t.ownerSub, t.productTypeId] })],
);

/** The last Split opened for a Trip, kept to compare with its Receipts later. */
export const splitSnapshot = pgTable("split_snapshot", {
	tripId: uuid("trip_id")
		.primaryKey()
		.references(() => trip.id, { onDelete: "cascade" }),
	computedAt: timestamp("computed_at", { withTimezone: true, mode: "date" })
		.defaultNow()
		.notNull(),
	result: jsonb("result").$type<unknown>().notNull(),
});

/**
 * One row per `item` line of a confirmed Receipt (data-model.md "purchase
 * (view)"), defined in SQL by migration 0007. Duplicates never appear.
 */
export const purchase = pgView("purchase", {
	ownerSub: text("owner_sub").notNull(),
	countryCode: text("country_code").notNull(),
	productTypeId: uuid("product_type_id").notNull(),
	purchasedOn: date("purchased_on", { mode: "string" }).notNull(),
	/** The Product's size times quantity, or the weight for kg lines; null when unknown. */
	sizeInTypeUnit: numeric("size_in_type_unit", { mode: "number" }),
	quantity: numeric("quantity", { mode: "number" }).notNull(),
	/** Packs bought: the quantity, or 1 for a kg line. */
	packs: numeric("packs", { mode: "number" }).notNull(),
	effectiveAmountMinor: integer("effective_amount_minor").notNull(),
	storeId: uuid("store_id").notNull(),
	receiptId: uuid("receipt_id").notNull(),
	receiptLineId: uuid("receipt_line_id").notNull(),
}).existing();

export type Country = typeof country.$inferSelect;
export type Chain = typeof chain.$inferSelect;
export type Store = typeof store.$inferSelect;
export type Source = typeof source.$inferSelect;
export type Run = typeof run.$inferSelect;
export type Category = typeof category.$inferSelect;
export type ProductType = typeof productType.$inferSelect;
export type Product = typeof product.$inferSelect;
export type Price = typeof price.$inferSelect;
export type SourceKind = (typeof sourceKind.enumValues)[number];
export type SourceCoverage = (typeof sourceCoverage.enumValues)[number];
export type SourceTransport = (typeof sourceTransport.enumValues)[number];
export type RunOutcome = (typeof runOutcome.enumValues)[number];
export type SizeUnit = (typeof sizeUnit.enumValues)[number];
export type PriceKind = (typeof priceKind.enumValues)[number];
export type Receipt = typeof receipt.$inferSelect;
export type ReceiptLine = typeof receiptLine.$inferSelect;
export type ReceiptTile = typeof receiptTile.$inferSelect;
export type Trip = typeof trip.$inferSelect;
export type ReceiptStatus = (typeof receiptStatus.enumValues)[number];
export type LineKind = (typeof lineKind.enumValues)[number];
export type QuantityUnit = (typeof quantityUnit.enumValues)[number];
export type MatchSource = (typeof matchSource.enumValues)[number];
export type Language = (typeof language.enumValues)[number];
