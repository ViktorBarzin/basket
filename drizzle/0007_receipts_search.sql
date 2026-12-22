-- Receipts (specs/002-receipts): trigram matching and the purchase view.
--
-- pg_trgm is a trusted extension, so the app role may create it (research
-- R3). It ranks a Receipt line's name against the Chain's Products and a
-- read Store against the Chain's Stores (research R7).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS product_name_trgm_idx ON product USING gin (name gin_trgm_ops);
--> statement-breakpoint
-- purchase (data-model.md "purchase (view)"): one row per item line of a
-- confirmed Receipt. Discount and deposit lines and duplicate Receipts never
-- appear. The effective amount adds the lines that adjust the item.
CREATE OR REPLACE VIEW purchase AS
SELECT
	r.owner_sub,
	r.country_code,
	pt.id AS product_type_id,
	(r.purchased_at AT TIME ZONE c.time_zone)::date AS purchased_on,
	CASE
		WHEN l.quantity_unit = 'kg' THEN
			CASE WHEN pt.unit IN ('g', 'ml') THEN l.quantity * 1000 END
		WHEN p.size_quantity IS NOT NULL AND p.size_unit = pt.unit THEN
			p.size_quantity * p.pack_count * l.quantity
	END AS size_in_type_unit,
	l.quantity,
	CASE WHEN l.quantity_unit = 'kg' THEN 1::numeric ELSE l.quantity END AS packs,
	(l.amount_minor + coalesce(adj.amount, 0))::integer AS effective_amount_minor,
	r.store_id,
	r.id AS receipt_id,
	l.id AS receipt_line_id
FROM receipt_line l
JOIN receipt r ON r.id = l.receipt_id AND r.status = 'confirmed'
JOIN country c ON c.code = r.country_code
LEFT JOIN product p ON p.id = l.product_id
JOIN product_type pt ON pt.id = coalesce(p.product_type_id, l.product_type_id)
LEFT JOIN LATERAL (
	SELECT sum(a.amount_minor) AS amount
	FROM receipt_line a
	WHERE a.adjusts_line_id = l.id
) adj ON true
WHERE l.kind = 'item';
