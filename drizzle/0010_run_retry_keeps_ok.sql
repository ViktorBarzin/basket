ALTER TABLE "chain_type_best" DROP CONSTRAINT "chain_type_best_price_id_no_card_price_id_fk";
--> statement-breakpoint
ALTER TABLE "chain_type_best" DROP CONSTRAINT "chain_type_best_price_id_with_card_price_id_fk";
--> statement-breakpoint
DROP INDEX "run_snapshot_day_unique";--> statement-breakpoint
ALTER TABLE "chain_type_best" ADD CONSTRAINT "chain_type_best_price_id_no_card_price_id_fk" FOREIGN KEY ("price_id_no_card") REFERENCES "public"."price"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_type_best" ADD CONSTRAINT "chain_type_best_price_id_with_card_price_id_fk" FOREIGN KEY ("price_id_with_card") REFERENCES "public"."price"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "run_snapshot_day_open_unique" ON "run" USING btree ("source_id","for_date") WHERE "run"."coverage" = 'snapshot' and "run"."outcome" <> 'ok';