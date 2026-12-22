CREATE TYPE "public"."due_action" AS ENUM('add', 'remove');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('en', 'bg');--> statement-breakpoint
CREATE TYPE "public"."line_kind" AS ENUM('item', 'discount', 'deposit');--> statement-breakpoint
CREATE TYPE "public"."match_source" AS ENUM('claude', 'shopper', 'none');--> statement-breakpoint
CREATE TYPE "public"."quantity_unit" AS ENUM('piece', 'kg');--> statement-breakpoint
CREATE TYPE "public"."receipt_status" AS ENUM('uploading', 'reading', 'read', 'unreadable', 'failed', 'confirmed', 'duplicate');--> statement-breakpoint
CREATE TYPE "public"."trip_status" AS ENUM('open', 'done');--> statement-breakpoint
CREATE TABLE "due_edit" (
	"trip_id" uuid NOT NULL,
	"product_type_id" uuid NOT NULL,
	"action" "due_action" NOT NULL,
	"quantity" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "due_edit_trip_id_product_type_id_pk" PRIMARY KEY("trip_id","product_type_id"),
	CONSTRAINT "due_edit_quantity_check" CHECK ("due_edit"."quantity" is null or "due_edit"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "receipt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_sub" text NOT NULL,
	"status" "receipt_status" DEFAULT 'uploading' NOT NULL,
	"chain_id" uuid,
	"store_id" uuid,
	"country_code" text,
	"purchased_at" timestamp with time zone,
	"total_minor" integer,
	"currency" text,
	"receipt_number" text,
	"fingerprint" text,
	"duplicate_of" uuid,
	"unreadable" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"read_store" jsonb,
	"read_raw" jsonb,
	"read_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "receipt_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"quantity" numeric NOT NULL,
	"quantity_unit" "quantity_unit" DEFAULT 'piece' NOT NULL,
	"amount_minor" integer NOT NULL,
	"kind" "line_kind" DEFAULT 'item' NOT NULL,
	"adjusts_line_id" uuid,
	"product_id" uuid,
	"product_type_id" uuid,
	"match_source" "match_source" DEFAULT 'none' NOT NULL,
	"price_id" bigint,
	"edited" boolean DEFAULT false NOT NULL,
	CONSTRAINT "receipt_line_quantity_check" CHECK ("receipt_line"."quantity" > 0),
	CONSTRAINT "receipt_line_adjusts_check" CHECK ("receipt_line"."kind" <> 'item' or "receipt_line"."adjusts_line_id" is null)
);
--> statement-breakpoint
CREATE TABLE "receipt_tile" (
	"receipt_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"bytes" integer NOT NULL,
	CONSTRAINT "receipt_tile_receipt_id_position_pk" PRIMARY KEY("receipt_id","position"),
	CONSTRAINT "receipt_tile_bytes_check" CHECK ("receipt_tile"."bytes" > 0 and "receipt_tile"."bytes" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "shopper_settings" (
	"sub" text PRIMARY KEY NOT NULL,
	"language" "language" DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trip" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_sub" text NOT NULL,
	"country_code" text NOT NULL,
	"trip_date" date NOT NULL,
	"status" "trip_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "due_edit" ADD CONSTRAINT "due_edit_trip_id_trip_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trip"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "due_edit" ADD CONSTRAINT "due_edit_product_type_id_product_type_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt" ADD CONSTRAINT "receipt_chain_id_chain_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chain"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt" ADD CONSTRAINT "receipt_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt" ADD CONSTRAINT "receipt_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt" ADD CONSTRAINT "receipt_duplicate_of_receipt_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."receipt"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_line" ADD CONSTRAINT "receipt_line_receipt_id_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_line" ADD CONSTRAINT "receipt_line_adjusts_line_id_receipt_line_id_fk" FOREIGN KEY ("adjusts_line_id") REFERENCES "public"."receipt_line"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_line" ADD CONSTRAINT "receipt_line_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_line" ADD CONSTRAINT "receipt_line_product_type_id_product_type_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_line" ADD CONSTRAINT "receipt_line_price_id_price_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."price"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_tile" ADD CONSTRAINT "receipt_tile_receipt_id_receipt_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipt"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip" ADD CONSTRAINT "trip_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_owner_fingerprint_confirmed_unique" ON "receipt" USING btree ("owner_sub","fingerprint") WHERE "receipt"."status" = 'confirmed';--> statement-breakpoint
CREATE INDEX "receipt_owner_created_idx" ON "receipt" USING btree ("owner_sub","created_at");--> statement-breakpoint
CREATE INDEX "receipt_line_receipt_idx" ON "receipt_line" USING btree ("receipt_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "trip_owner_country_open_unique" ON "trip" USING btree ("owner_sub","country_code") WHERE "trip"."status" = 'open';