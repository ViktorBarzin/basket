-- 004 Explore (specs/004-explore/data-model.md "type_best", research R2, R3).
--
-- type_best(country, day, store_ids) gives, per Chain and Product type of the
-- Country, the lowest unit price (minor units per kg, L or piece) on `day`:
--   best_unit_no_card:   Shelf and Promo Prices without may_include_card,
--                        a price anyone pays (index.cards-toggle off);
--   best_unit_with_card: every kind, Card and card-folded Promo included.
-- Eligible Prices: current_price(day, day) (fresh and valid, so a stale Price
-- never enters, fresh.stale-after-limit), Products with a size inside the
-- type's band (price.size-band), a leaflet Price only when the Chain has no
-- other kind for the type, and with Stores named, a Product's Online price
-- only when it has no In-store price in scope (price.in-store-wins).
-- store_ids null: every Store and Chain-wide Prices; else those Stores and
-- Chain-wide Prices.
CREATE OR REPLACE FUNCTION type_best(p_country text, p_day date, p_store_ids uuid[])
RETURNS TABLE (
	chain_id uuid,
	product_type_id uuid,
	best_unit_no_card numeric,
	price_id_no_card bigint,
	product_id_no_card uuid,
	best_unit_with_card numeric,
	price_id_with_card bigint,
	product_id_with_card uuid,
	store_count integer
)
LANGUAGE sql STABLE AS $$
	WITH eligible AS (
		SELECT cp.price_id, cp.product_id, cp.store_id, cp.kind, cp.may_include_card,
			cp.source_kind, cp.chain_id, pr.product_type_id,
			round(
				cp.amount_minor::numeric * CASE WHEN pr.size_unit = 'piece' THEN 1 ELSE 1000 END
					/ (pr.size_quantity * pr.pack_count),
				4
			) AS unit_price
		FROM current_price(p_day, p_day) cp
		JOIN product pr ON pr.id = cp.product_id
		JOIN product_type pt ON pt.id = pr.product_type_id
		WHERE cp.country_code = p_country
			AND pr.superseded_by IS NULL
			AND pr.size_quantity IS NOT NULL
			AND pr.size_unit = pt.unit
			AND pr.size_quantity * pr.pack_count BETWEEN pt.band_min AND pt.band_max
			AND (p_store_ids IS NULL OR cp.store_id IS NULL OR cp.store_id = ANY (p_store_ids))
	),
	unshadowed AS (
		SELECT e.* FROM eligible e
		WHERE e.source_kind <> 'leaflet'
			OR NOT EXISTS (
				SELECT 1 FROM eligible o
				WHERE o.chain_id = e.chain_id
					AND o.product_type_id = e.product_type_id
					AND o.source_kind <> 'leaflet'
			)
	),
	picked AS (
		SELECT u.* FROM unshadowed u
		WHERE p_store_ids IS NULL
			OR u.source_kind <> 'online'
			OR NOT EXISTS (
				SELECT 1 FROM unshadowed i
				WHERE i.product_id = u.product_id
					AND i.source_kind IN ('in_store', 'receipt')
			)
	),
	no_card AS (
		SELECT DISTINCT ON (p.chain_id, p.product_type_id)
			p.chain_id, p.product_type_id, p.unit_price, p.price_id, p.product_id
		FROM picked p
		WHERE p.kind IN ('shelf', 'promo') AND NOT p.may_include_card
		ORDER BY p.chain_id, p.product_type_id, p.unit_price, p.price_id
	),
	with_card AS (
		SELECT DISTINCT ON (p.chain_id, p.product_type_id)
			p.chain_id, p.product_type_id, p.unit_price, p.price_id, p.product_id
		FROM picked p
		ORDER BY p.chain_id, p.product_type_id, p.unit_price, p.price_id
	),
	scope AS (
		SELECT p.chain_id, p.product_type_id, count(DISTINCT p.store_id)::integer AS store_count
		FROM picked p
		GROUP BY p.chain_id, p.product_type_id
	)
	SELECT s.chain_id, s.product_type_id,
		nc.unit_price, nc.price_id, nc.product_id,
		wc.unit_price, wc.price_id, wc.product_id,
		s.store_count
	FROM scope s
	LEFT JOIN no_card nc ON nc.chain_id = s.chain_id AND nc.product_type_id = s.product_type_id
	JOIN with_card wc ON wc.chain_id = s.chain_id AND wc.product_type_id = s.product_type_id
$$;
--> statement-breakpoint
-- agent.read-only-sql (contracts/sql-views.md, research R12): schema agent
-- holds read-only views over shared data only. The views run with their
-- owner's rights, so role basket_agent_ro reads them and no base table.
-- They call no function, since a function body runs with the caller's rights.
CREATE SCHEMA IF NOT EXISTS agent;
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.countries AS
SELECT co.code, co.currency, co.time_zone FROM public.country co;
--> statement-breakpoint
COMMENT ON VIEW agent.countries IS 'Countries Basket collects Prices in. Prices are never compared across Countries.';
--> statement-breakpoint
COMMENT ON COLUMN agent.countries.code IS 'GB or BG.';
--> statement-breakpoint
COMMENT ON COLUMN agent.countries.currency IS 'GBP or EUR; every money column of the Country is in its minor units.';
--> statement-breakpoint
COMMENT ON COLUMN agent.countries.time_zone IS 'The time zone days are counted in.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.chains AS
SELECT lower(c.country_code) || '-' || c.slug AS key, c.country_code, c.slug, c.name, c.loyalty_card_name
FROM public.chain c;
--> statement-breakpoint
COMMENT ON VIEW agent.chains IS 'Retail Chains. key is the Chain key used in Views and the API, such as gb-tesco.';
--> statement-breakpoint
COMMENT ON COLUMN agent.chains.key IS 'Chain key: lower-case Country code, a dash and the slug, such as gb-tesco.';
--> statement-breakpoint
COMMENT ON COLUMN agent.chains.country_code IS 'GB or BG.';
--> statement-breakpoint
COMMENT ON COLUMN agent.chains.slug IS 'Unique per Country only; use key across Countries.';
--> statement-breakpoint
COMMENT ON COLUMN agent.chains.name IS 'Display name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.chains.loyalty_card_name IS 'The Chain''s Loyalty card, or null when it has no Card price.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.stores AS
SELECT s.id, lower(c.country_code) || '-' || c.slug AS chain_key, s.name, s.city, s.settlement_code, s.address
FROM public.store s JOIN public.chain c ON c.id = s.chain_id;
--> statement-breakpoint
COMMENT ON VIEW agent.stores IS 'Physical Stores of a Chain. Chain-wide Prices have no Store.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.id IS 'Store id, used in Views as stores.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.chain_key IS 'The Chain''s key.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.name IS 'Store name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.city IS 'City.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.settlement_code IS 'EKATTE code (Bulgaria), else null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.stores.address IS 'Street address, when known.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.sources AS
WITH last_ok AS (
	SELECT r.source_id, max(r.for_date) AS for_date, max(r.finished_at) AS finished_at
	FROM public.run r WHERE r.outcome = 'ok' GROUP BY r.source_id
), latest AS (
	SELECT DISTINCT ON (r.source_id) r.source_id, r.outcome
	FROM public.run r WHERE r.outcome <> 'running'
	ORDER BY r.source_id, r.started_at DESC
)
SELECT s.slug, s.country_code, lower(c.country_code) || '-' || c.slug AS chain_key,
	s.kind, s.coverage,
	CASE
		WHEN NOT s.enabled OR (s.retired_on IS NOT NULL AND s.retired_on <= (now() AT TIME ZONE co.time_zone)::date) THEN 'stopped'
		WHEN s.kind = 'receipt' THEN 'ok'
		WHEN s.transport = 'none' THEN 'no_route'
		WHEN la.outcome = 'blocked' THEN 'blocked'
		WHEN la.outcome IN ('failed', 'empty') THEN 'failing'
		WHEN lo.for_date IS NULL OR (now() AT TIME ZONE co.time_zone)::date - lo.for_date > s.freshness_days THEN 'stale'
		ELSE 'ok'
	END AS status,
	lo.finished_at AS last_good_run_at,
	s.freshness_days
FROM public.source s
JOIN public.country co ON co.code = s.country_code
LEFT JOIN public.chain c ON c.id = s.chain_id
LEFT JOIN last_ok lo ON lo.source_id = s.id
LEFT JOIN latest la ON la.source_id = s.id;
--> statement-breakpoint
COMMENT ON VIEW agent.sources IS 'Where Prices come from, with a status worked out as 001''s deriveStatus does.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.slug IS 'Source slug, used in Views as sources.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.country_code IS 'GB or BG.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.chain_key IS 'The Chain''s key, or null for a file that covers many Chains.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.kind IS 'in_store, online, leaflet or receipt.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.coverage IS 'snapshot (a full list each run) or partial.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.status IS 'ok, stale, blocked, failing, stopped or no_route.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.last_good_run_at IS 'When the latest ok run finished.';
--> statement-breakpoint
COMMENT ON COLUMN agent.sources.freshness_days IS 'Days a Price stays fresh after it was last seen.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.categories AS
SELECT k.slug, k.name_en, k.name_bg, k.sort_order FROM public.category k;
--> statement-breakpoint
COMMENT ON VIEW agent.categories IS 'Groups of Product types, such as dairy-eggs. Every Product type has exactly one.';
--> statement-breakpoint
COMMENT ON COLUMN agent.categories.slug IS 'Category slug, used in Views as categories.';
--> statement-breakpoint
COMMENT ON COLUMN agent.categories.name_en IS 'English name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.categories.name_bg IS 'Bulgarian name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.categories.sort_order IS 'Display order.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.product_types AS
SELECT pt.slug, pt.name_en, pt.name_bg, k.slug AS category_slug, pt.unit, pt.band_min, pt.band_max,
	CASE WHEN pt.unit = 'piece' THEN (pt.band_min + pt.band_max) / 2
		ELSE (pt.band_min + pt.band_max) / 2000 END AS reference_quantity
FROM public.product_type pt JOIN public.category k ON k.id = pt.category_id;
--> statement-breakpoint
COMMENT ON VIEW agent.product_types IS 'Kinds of item at a set size that any brand can fill. reference_quantity is what the Price index prices.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.slug IS 'Product type slug, used in Views as types.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.name_en IS 'English name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.name_bg IS 'Bulgarian name.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.category_slug IS 'Its Category.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.unit IS 'g, ml or piece: the unit of the size band.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.band_min IS 'Smallest pack that counts, in unit.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.band_max IS 'Largest pack that counts, in unit.';
--> statement-breakpoint
COMMENT ON COLUMN agent.product_types.reference_quantity IS 'Band midpoint in kg, L or pieces; the Price index sums unit price times this.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.products AS
SELECT p.id, lower(c.country_code) || '-' || c.slug AS chain_key, p.code, p.name, p.brand,
	p.size_quantity, p.size_unit, p.pack_count, p.ean, pt.slug AS type_slug
FROM public.product p
JOIN public.chain c ON c.id = p.chain_id
LEFT JOIN public.product_type pt ON pt.id = p.product_type_id;
--> statement-breakpoint
COMMENT ON VIEW agent.products IS 'One Chain''s sellable items, each assigned to at most one Product type.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.id IS 'Product id.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.chain_key IS 'The Chain''s key.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.code IS 'The Chain''s own code for it.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.name IS 'Name as the Chain writes it.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.brand IS 'Brand, when known.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.size_quantity IS 'Pack size per item in size_unit, or null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.size_unit IS 'g, ml or piece, or null when the size is unknown.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.pack_count IS 'Items per pack.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.ean IS 'Barcode, when known.';
--> statement-breakpoint
COMMENT ON COLUMN agent.products.type_slug IS 'Its Product type, or null when not assigned yet.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.prices AS
WITH last_ok AS (
	SELECT r.source_id, max(r.for_date) AS for_date
	FROM public.run r WHERE r.outcome = 'ok' GROUP BY r.source_id
), base AS (
	SELECT p.id AS price_id, p.product_id, lower(c.country_code) || '-' || c.slug AS chain_key,
		c.country_code, p.store_id, pt.slug AS type_slug, k.slug AS category_slug,
		s.slug AS source_slug, s.kind AS source_kind, p.kind, p.amount_minor,
		CASE WHEN pr.size_quantity > 0 AND pr.size_unit IS NOT NULL THEN round(
			p.amount_minor::numeric * CASE WHEN pr.size_unit = 'piece' THEN 1 ELSE 1000 END
				/ (pr.size_quantity * pr.pack_count), 2) END AS unit_price_minor,
		CASE pr.size_unit WHEN 'g' THEN 'kg' WHEN 'ml' THEN 'L' WHEN 'piece' THEN 'piece' END AS unit,
		s.kind = 'online' AS online, p.may_include_card, p.valid_from, p.valid_to, p.seen_from, p.seen_to,
		CASE WHEN p.seen_to IS NOT NULL THEN p.seen_to
			WHEN s.coverage = 'partial' THEN coalesce(p.last_seen_on, p.seen_from)
			ELSE lo.for_date END AS last_seen,
		(now() AT TIME ZONE co.time_zone)::date AS today,
		s.kind AS kind_of_source, s.freshness_days
	FROM public.price p
	JOIN public.product pr ON pr.id = p.product_id
	JOIN public.chain c ON c.id = pr.chain_id
	JOIN public.country co ON co.code = c.country_code
	JOIN public.source s ON s.id = p.source_id
	LEFT JOIN public.product_type pt ON pt.id = pr.product_type_id
	LEFT JOIN public.category k ON k.id = pt.category_id
	LEFT JOIN last_ok lo ON lo.source_id = s.id
), marked AS (
	SELECT r.*,
		CASE
			WHEN r.kind_of_source = 'leaflet' AND r.valid_to IS NOT NULL THEN r.today <= r.valid_to
			ELSE r.last_seen IS NOT NULL AND r.today - r.last_seen <= r.freshness_days
		END AS fresh,
		(r.valid_from IS NULL OR r.valid_from <= r.today) AND (r.valid_to IS NULL OR r.today <= r.valid_to) AS valid
	FROM base r
)
SELECT m.price_id, m.product_id, m.chain_key, m.country_code, m.store_id, m.type_slug, m.category_slug,
	m.source_slug, m.source_kind, m.kind, m.amount_minor, m.unit_price_minor, m.unit, m.online,
	m.may_include_card, m.valid_from, m.valid_to, m.seen_from, m.seen_to, m.last_seen,
	(m.seen_to IS NULL AND NOT m.fresh) AS stale
FROM marked m;
--> statement-breakpoint
COMMENT ON VIEW agent.prices IS 'Every Price interval, with its unit price and whether it is stale today. Never sum or rank across Countries.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.price_id IS 'Price id.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.product_id IS 'The Product.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.chain_key IS 'The Chain''s key.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.country_code IS 'GB or BG; never sum or rank across Countries.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.store_id IS 'The Store, or null for a Chain-wide Price (most Online prices).';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.type_slug IS 'The Product''s type, or null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.category_slug IS 'The type''s Category, or null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.source_slug IS 'Where the Price came from.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.source_kind IS 'in_store, online, leaflet or receipt.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.kind IS 'shelf, promo or card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.amount_minor IS 'Pack price in minor units (pence, euro cents).';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.unit_price_minor IS 'Minor units per kg, L or piece; null when the Product has no size.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.unit IS 'kg, L or piece: what unit_price_minor is per.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.online IS 'True for an Online price.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.may_include_card IS 'True for a gov-file Promo price that may need a Loyalty card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.valid_from IS 'First day of a promotion, when the source says.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.valid_to IS 'Last day of a promotion, when the source says.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.seen_from IS 'First day this amount was seen.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.seen_to IS 'Last day of this amount; null while it is open.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.last_seen IS 'Last day the Source confirmed it.';
--> statement-breakpoint
COMMENT ON COLUMN agent.prices.stale IS 'True for an open Price its Source has not confirmed within freshness_days, as of today in the Country.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.current_prices AS
WITH last_ok AS (
	SELECT r.source_id, max(r.for_date) AS for_date
	FROM public.run r WHERE r.outcome = 'ok' GROUP BY r.source_id
), base AS (
	SELECT p.id AS price_id, p.product_id, lower(c.country_code) || '-' || c.slug AS chain_key,
		c.country_code, p.store_id, pt.slug AS type_slug, k.slug AS category_slug,
		s.slug AS source_slug, s.kind AS source_kind, p.kind, p.amount_minor,
		CASE WHEN pr.size_quantity > 0 AND pr.size_unit IS NOT NULL THEN round(
			p.amount_minor::numeric * CASE WHEN pr.size_unit = 'piece' THEN 1 ELSE 1000 END
				/ (pr.size_quantity * pr.pack_count), 2) END AS unit_price_minor,
		CASE pr.size_unit WHEN 'g' THEN 'kg' WHEN 'ml' THEN 'L' WHEN 'piece' THEN 'piece' END AS unit,
		s.kind = 'online' AS online, p.may_include_card, p.valid_from, p.valid_to, p.seen_from, p.seen_to,
		CASE WHEN p.seen_to IS NOT NULL THEN p.seen_to
			WHEN s.coverage = 'partial' THEN coalesce(p.last_seen_on, p.seen_from)
			ELSE lo.for_date END AS last_seen,
		(now() AT TIME ZONE co.time_zone)::date AS today,
		s.kind AS kind_of_source, s.freshness_days
	FROM public.price p
	JOIN public.product pr ON pr.id = p.product_id
	JOIN public.chain c ON c.id = pr.chain_id
	JOIN public.country co ON co.code = c.country_code
	JOIN public.source s ON s.id = p.source_id
	LEFT JOIN public.product_type pt ON pt.id = pr.product_type_id
	LEFT JOIN public.category k ON k.id = pt.category_id
	LEFT JOIN last_ok lo ON lo.source_id = s.id
), marked AS (
	SELECT r.*,
		CASE
			WHEN r.kind_of_source = 'leaflet' AND r.valid_to IS NOT NULL THEN r.today <= r.valid_to
			ELSE r.last_seen IS NOT NULL AND r.today - r.last_seen <= r.freshness_days
		END AS fresh,
		(r.valid_from IS NULL OR r.valid_from <= r.today) AND (r.valid_to IS NULL OR r.today <= r.valid_to) AS valid
	FROM base r
)
SELECT m.price_id, m.product_id, m.chain_key, m.country_code, m.store_id, m.type_slug, m.category_slug,
	m.source_slug, m.source_kind, m.kind, m.amount_minor, m.unit_price_minor, m.unit, m.online,
	m.may_include_card, m.valid_from, m.valid_to, m.seen_from, m.seen_to, m.last_seen,
	(m.seen_to IS NULL AND NOT m.fresh) AS stale
FROM marked m
WHERE m.seen_to IS NULL AND m.fresh AND m.valid;
--> statement-breakpoint
COMMENT ON VIEW agent.current_prices IS 'The Prices current today in each Country: open, fresh and valid. The same columns as agent.prices.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.price_id IS 'Price id.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.product_id IS 'The Product.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.chain_key IS 'The Chain''s key.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.country_code IS 'GB or BG; never sum or rank across Countries.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.store_id IS 'The Store, or null for a Chain-wide Price (most Online prices).';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.type_slug IS 'The Product''s type, or null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.category_slug IS 'The type''s Category, or null.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.source_slug IS 'Where the Price came from.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.source_kind IS 'in_store, online, leaflet or receipt.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.kind IS 'shelf, promo or card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.amount_minor IS 'Pack price in minor units (pence, euro cents).';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.unit_price_minor IS 'Minor units per kg, L or piece; null when the Product has no size.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.unit IS 'kg, L or piece: what unit_price_minor is per.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.online IS 'True for an Online price.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.may_include_card IS 'True for a gov-file Promo price that may need a Loyalty card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.valid_from IS 'First day of a promotion, when the source says.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.valid_to IS 'Last day of a promotion, when the source says.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.seen_from IS 'First day this amount was seen.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.seen_to IS 'Last day of this amount; null while it is open.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.last_seen IS 'Last day the Source confirmed it.';
--> statement-breakpoint
COMMENT ON COLUMN agent.current_prices.stale IS 'True for an open Price its Source has not confirmed within freshness_days, as of today in the Country.';
--> statement-breakpoint
CREATE OR REPLACE VIEW agent.price_index_inputs AS
SELECT b.country_code, b.day, lower(c.country_code) || '-' || c.slug AS chain_key, pt.slug AS type_slug,
	k.slug AS category_slug,
	CASE WHEN pt.unit = 'piece' THEN (pt.band_min + pt.band_max) / 2
		ELSE (pt.band_min + pt.band_max) / 2000 END AS reference_quantity,
	b.best_unit_no_card, b.best_unit_with_card, b.product_id_no_card, b.product_id_with_card
FROM public.chain_type_best b
JOIN public.chain c ON c.id = b.chain_id
JOIN public.product_type pt ON pt.id = b.product_type_id
JOIN public.category k ON k.id = pt.category_id;
--> statement-breakpoint
COMMENT ON VIEW agent.price_index_inputs IS 'Each Chain''s best unit price per Product type and day, the input of the Price index. Sum best unit times reference_quantity over types every ranked Chain prices.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.country_code IS 'GB or BG.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.day IS 'The day, in the Country''s time zone.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.chain_key IS 'The Chain''s key.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.type_slug IS 'The Product type.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.category_slug IS 'The type''s Category today.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.reference_quantity IS 'Band midpoint in kg, L or pieces.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.best_unit_no_card IS 'Lowest unit price anyone pays: Shelf and Promo without a card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.best_unit_with_card IS 'Lowest unit price with every card: Card and card-folded Promo included.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.product_id_no_card IS 'The Product behind best_unit_no_card.';
--> statement-breakpoint
COMMENT ON COLUMN agent.price_index_inputs.product_id_with_card IS 'The Product behind best_unit_with_card.';
--> statement-breakpoint
-- The role is made by infra (stacks/dbaas); grant only where it exists.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'basket_agent_ro') THEN
		GRANT USAGE ON SCHEMA agent TO basket_agent_ro;
		GRANT SELECT ON ALL TABLES IN SCHEMA agent TO basket_agent_ro;
	END IF;
END
$$;
