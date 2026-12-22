CREATE TABLE "loyalty_card" (
	"owner_sub" text NOT NULL,
	"chain_id" uuid NOT NULL,
	CONSTRAINT "loyalty_card_owner_sub_chain_id_pk" PRIMARY KEY("owner_sub","chain_id")
);
--> statement-breakpoint
CREATE TABLE "my_store" (
	"owner_sub" text NOT NULL,
	"store_id" uuid NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "my_store_owner_sub_store_id_pk" PRIMARY KEY("owner_sub","store_id")
);
--> statement-breakpoint
CREATE TABLE "pinned_brand" (
	"owner_sub" text NOT NULL,
	"product_type_id" uuid NOT NULL,
	"brand" text NOT NULL,
	CONSTRAINT "pinned_brand_owner_sub_product_type_id_pk" PRIMARY KEY("owner_sub","product_type_id")
);
--> statement-breakpoint
CREATE TABLE "shopper_country_setting" (
	"owner_sub" text NOT NULL,
	"country_code" text NOT NULL,
	"min_saving_minor" integer DEFAULT 500 NOT NULL,
	CONSTRAINT "shopper_country_setting_owner_sub_country_code_pk" PRIMARY KEY("owner_sub","country_code"),
	CONSTRAINT "shopper_country_setting_min_saving_check" CHECK ("shopper_country_setting"."min_saving_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "split_snapshot" (
	"trip_id" uuid PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shopper_settings" ADD COLUMN "max_stores" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_card" ADD CONSTRAINT "loyalty_card_chain_id_chain_id_fk" FOREIGN KEY ("chain_id") REFERENCES "public"."chain"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "my_store" ADD CONSTRAINT "my_store_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pinned_brand" ADD CONSTRAINT "pinned_brand_product_type_id_product_type_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopper_country_setting" ADD CONSTRAINT "shopper_country_setting_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_snapshot" ADD CONSTRAINT "split_snapshot_trip_id_trip_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trip"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shopper_settings" ADD CONSTRAINT "shopper_settings_max_stores_check" CHECK ("shopper_settings"."max_stores" between 1 and 5);