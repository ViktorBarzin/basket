CREATE TYPE "public"."price_kind" AS ENUM('shelf', 'promo', 'card');--> statement-breakpoint
CREATE TYPE "public"."run_outcome" AS ENUM('running', 'ok', 'empty', 'blocked', 'failed');--> statement-breakpoint
CREATE TYPE "public"."size_unit" AS ENUM('g', 'ml', 'piece');--> statement-breakpoint
CREATE TYPE "public"."source_coverage" AS ENUM('snapshot', 'partial');--> statement-breakpoint
CREATE TYPE "public"."source_egress" AS ENUM('direct', 'london');--> statement-breakpoint
CREATE TYPE "public"."source_kind" AS ENUM('in_store', 'online', 'leaflet', 'receipt');--> statement-breakpoint
CREATE TYPE "public"."source_transport" AS ENUM('direct', 'impersonate', 'browser', 'none');--> statement-breakpoint
CREATE TYPE "public"."type_origin" AS ENUM('seed', 'claude', 'shopper');--> statement-breakpoint
CREATE TYPE "public"."type_source" AS ENUM('rule', 'claude', 'shopper');--> statement-breakpoint
CREATE TABLE "chain" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"loyalty_card_name" text,
	"kzp_eik" text,
	CONSTRAINT "chain_kzp_eik_unique" UNIQUE("kzp_eik"),
	CONSTRAINT "chain_country_slug_unique" UNIQUE("country_code","slug")
);
--> statement-breakpoint
CREATE TABLE "country" (
	"code" text PRIMARY KEY NOT NULL,
	"currency" text NOT NULL,
	"time_zone" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kzp_file" (
	"file_date" date PRIMARY KEY NOT NULL,
	"archive_key" text NOT NULL,
	"bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"loaded_run_id" uuid
);
--> statement-breakpoint
CREATE TABLE "price" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "price_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"product_id" uuid NOT NULL,
	"store_id" uuid,
	"source_id" uuid NOT NULL,
	"kind" "price_kind" NOT NULL,
	"amount_minor" integer NOT NULL,
	"may_include_card" boolean DEFAULT false NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"seen_from" date NOT NULL,
	"seen_to" date,
	"last_seen_on" date,
	"receipt_line_id" uuid,
	"run_id" uuid,
	CONSTRAINT "price_amount_positive" CHECK ("price"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "product" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chain_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"brand" text,
	"size_quantity" numeric,
	"size_unit" "size_unit",
	"pack_count" integer DEFAULT 1 NOT NULL,
	"ean" text,
	"product_type_id" uuid,
	"type_source" "type_source",
	"type_assigned_at" timestamp with time zone,
	"superseded_by" uuid,
	"raw" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_type" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name_en" text NOT NULL,
	"name_bg" text NOT NULL,
	"unit" "size_unit" NOT NULL,
	"band_min" numeric NOT NULL,
	"band_max" numeric NOT NULL,
	"kzp_category" integer,
	"search_terms_en" text[] DEFAULT '{}'::text[] NOT NULL,
	"search_terms_bg" text[] DEFAULT '{}'::text[] NOT NULL,
	"uk_staple" boolean DEFAULT false NOT NULL,
	"origin" "type_origin" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_type_slug_unique" UNIQUE("slug"),
	CONSTRAINT "product_type_kzp_category_unique" UNIQUE("kzp_category"),
	CONSTRAINT "product_type_band_check" CHECK ("product_type"."band_min" <= "product_type"."band_max")
);
--> statement-breakpoint
CREATE TABLE "run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"coverage" "source_coverage" NOT NULL,
	"for_date" date NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" "run_outcome" DEFAULT 'running' NOT NULL,
	"prices_seen" integer DEFAULT 0 NOT NULL,
	"prices_changed" integer DEFAULT 0 NOT NULL,
	"products_new" integer DEFAULT 0 NOT NULL,
	"items_skipped" integer DEFAULT 0 NOT NULL,
	"requests_by_status" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stop_status" integer,
	"stop_reason" text,
	"archive_key" text
);
--> statement-breakpoint
CREATE TABLE "source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"country_code" text NOT NULL,
	"chain_id" uuid,
	"kind" "source_kind" NOT NULL,
	"coverage" "source_coverage" NOT NULL,
	"transport" "source_transport" NOT NULL,
	"egress" "source_egress" DEFAULT 'direct' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"freshness_days" integer DEFAULT 2 NOT NULL,
	"max_requests" integer DEFAULT 400 NOT NULL,
	"request_delay_ms" integer DEFAULT 1000 NOT NULL,
	"schedule" text,
	"retired_on" date,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "source_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "store" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chain_id" uuid NOT NULL,
	"name" text NOT NULL,
	"external_key" text,
	"settlement_code" text,
	"city" text NOT NULL,
	"address" text,
	"added_by_sub" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_chain_external_key_unique" UNIQUE("chain_id","external_key")
);
--> statement-breakpoint
CREATE TABLE "type_correction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"from_type_id" uuid,
	"to_type_id" uuid NOT NULL,
	"shopper_sub" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "watched_settlement" (
	"settlement_code" text PRIMARY KEY NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chain" ADD CONSTRAINT "chain_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kzp_file" ADD CONSTRAINT "kzp_file_loaded_run_id_run_id_fk" FOREIGN KEY ("loaded_run_id") REFERENCES "public"."run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price" ADD CONSTRAINT "price_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price" ADD CONSTRAINT "price_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price" ADD CONSTRAINT "price_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price" ADD CONSTRAINT "price_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_chain_id_chain_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chain"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_product_type_id_product_type_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_superseded_by_product_id_fk" FOREIGN KEY ("superseded_by") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_first_seen_run_id_run_id_fk" FOREIGN KEY ("first_seen_run_id") REFERENCES "public"."run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_source_id_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source" ADD CONSTRAINT "source_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source" ADD CONSTRAINT "source_chain_id_chain_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chain"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_chain_id_chain_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chain"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "type_correction" ADD CONSTRAINT "type_correction_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "type_correction" ADD CONSTRAINT "type_correction_from_type_id_product_type_id_fk" FOREIGN KEY ("from_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "type_correction" ADD CONSTRAINT "type_correction_to_type_id_product_type_id_fk" FOREIGN KEY ("to_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_open_row_unique" ON "price" USING btree ("product_id",coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid),"source_id","kind") WHERE "price"."seen_to" is null;--> statement-breakpoint
CREATE INDEX "price_history_idx" ON "price" USING btree ("product_id","seen_from");--> statement-breakpoint
CREATE INDEX "price_source_open_idx" ON "price" USING btree ("source_id") WHERE "price"."seen_to" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "product_chain_code_current_unique" ON "product" USING btree ("chain_id","code") WHERE "product"."superseded_by" is null;--> statement-breakpoint
CREATE INDEX "product_type_idx" ON "product" USING btree ("product_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "run_snapshot_day_unique" ON "run" USING btree ("source_id","for_date") WHERE "run"."coverage" = 'snapshot';--> statement-breakpoint
CREATE INDEX "run_source_started_idx" ON "run" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE INDEX "store_settlement_idx" ON "store" USING btree ("settlement_code");