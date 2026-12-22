-- Current Price (specs/001-prices/data-model.md, "Current Price").
--
-- price_status(as_of, valid_on) gives every open Price row first seen on or
-- before as_of, with its last sighting and two flags. A row first seen after
-- as_of was not the price on as_of, so a past day never gets today's Prices:
--   fresh: as_of - last sighting <= the Source's freshness_days, where the
--          last sighting is last_seen_on (or seen_from) for partial Sources
--          and the Source's latest ok Run date for snapshot Sources; for a
--          leaflet Price with an end date, fresh while as_of <= valid_to.
--          A sighting after as_of counts as fresh, since the open row held
--          from seen_from through it.
--   valid: valid_from <= valid_on (or null) and valid_on <= valid_to (or null).
-- current_price(as_of, valid_on) keeps the rows that are both, and is what
-- every comparison reads (outcome.no-stale-as-current).
CREATE OR REPLACE FUNCTION price_status(as_of date, valid_on date)
RETURNS TABLE (
	price_id bigint,
	product_id uuid,
	store_id uuid,
	source_id uuid,
	kind price_kind,
	amount_minor integer,
	may_include_card boolean,
	valid_from date,
	valid_to date,
	seen_from date,
	source_kind source_kind,
	chain_id uuid,
	country_code text,
	last_sighting date,
	fresh boolean,
	valid boolean
)
LANGUAGE sql STABLE AS $$
	WITH last_ok AS (
		SELECT r.source_id, max(r.for_date) AS for_date
		FROM run r
		WHERE r.outcome = 'ok'
		GROUP BY r.source_id
	)
	SELECT
		p.id, p.product_id, p.store_id, p.source_id, p.kind, p.amount_minor,
		p.may_include_card, p.valid_from, p.valid_to, p.seen_from,
		s.kind, pr.chain_id, s.country_code,
		sighting.last_sighting,
		CASE
			WHEN s.kind = 'leaflet' AND p.valid_to IS NOT NULL THEN as_of <= p.valid_to
			ELSE sighting.last_sighting IS NOT NULL
				AND as_of - sighting.last_sighting <= s.freshness_days
		END,
		(p.valid_from IS NULL OR p.valid_from <= valid_on)
			AND (p.valid_to IS NULL OR valid_on <= p.valid_to)
	FROM price p
	JOIN source s ON s.id = p.source_id
	JOIN product pr ON pr.id = p.product_id
	LEFT JOIN last_ok lo ON lo.source_id = s.id
	CROSS JOIN LATERAL (
		SELECT CASE
			WHEN s.coverage = 'partial' THEN coalesce(p.last_seen_on, p.seen_from)
			ELSE lo.for_date
		END AS last_sighting
	) sighting
	WHERE p.seen_to IS NULL AND p.seen_from <= as_of
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION current_price(as_of date, valid_on date)
RETURNS TABLE (
	price_id bigint,
	product_id uuid,
	store_id uuid,
	source_id uuid,
	kind price_kind,
	amount_minor integer,
	may_include_card boolean,
	valid_from date,
	valid_to date,
	seen_from date,
	source_kind source_kind,
	chain_id uuid,
	country_code text,
	last_sighting date,
	fresh boolean,
	valid boolean
)
LANGUAGE sql STABLE AS $$
	SELECT * FROM price_status(as_of, valid_on) WHERE fresh AND valid
$$;
