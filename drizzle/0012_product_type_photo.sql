CREATE TABLE "product_type_photo" (
	"country_code" text NOT NULL,
	"day" date NOT NULL,
	"product_type_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	CONSTRAINT "product_type_photo_country_code_day_product_type_id_pk" PRIMARY KEY("country_code","day","product_type_id")
);
--> statement-breakpoint
ALTER TABLE "product_type_photo" ADD CONSTRAINT "product_type_photo_country_code_country_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."country"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_type_photo" ADD CONSTRAINT "product_type_photo_product_type_id_product_type_id_fk" FOREIGN KEY ("product_type_id") REFERENCES "public"."product_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_type_photo" ADD CONSTRAINT "product_type_photo_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE no action ON UPDATE no action;