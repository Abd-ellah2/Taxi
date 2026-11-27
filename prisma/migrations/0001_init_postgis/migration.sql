-- ============================================================================
-- PostGIS Extension, Spatial GIST Indexes & Financial Integrity Constraints
-- Run alongside Prisma migrations for Red Sea & Upper Egypt Mobility Platform
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. PostGIS GIST Spatial Indexes (SRID 4326 - WGS84)
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_geofence_zones_boundary_gist
  ON geofence_zones USING GIST (boundary);

CREATE INDEX IF NOT EXISTS idx_geofence_zones_centroid_gist
  ON geofence_zones USING GIST (centroid);

CREATE INDEX IF NOT EXISTS idx_hotels_location_gist
  ON hotels USING GIST (location);

CREATE INDEX IF NOT EXISTS idx_hotels_gate_pickup_gist
  ON hotels USING GIST (gate_pickup_point);

CREATE INDEX IF NOT EXISTS idx_drivers_current_location_gist
  ON drivers USING GIST (current_location)
  WHERE is_online = true;

CREATE INDEX IF NOT EXISTS idx_rides_pickup_point_gist
  ON rides USING GIST (pickup_point);

CREATE INDEX IF NOT EXISTS idx_rides_dropoff_point_gist
  ON rides USING GIST (dropoff_point);

CREATE INDEX IF NOT EXISTS idx_telemetry_logs_point_gist
  ON driver_telemetry_logs USING GIST (point);

CREATE INDEX IF NOT EXISTS idx_sos_incidents_location_gist
  ON sos_incidents USING GIST (location);

-- ----------------------------------------------------------------------------
-- 2. Atomic Bidding & Financial Integrity Constraints
-- ----------------------------------------------------------------------------

-- Guarantees at most ONE accepted bid per ride at the database layer
CREATE UNIQUE INDEX IF NOT EXISTS uq_ride_accepted_bid
  ON ride_bids (ride_id)
  WHERE status = 'ACCEPTED';

-- Prevents negative monetary fares on rides and bids
ALTER TABLE rides
  ADD CONSTRAINT chk_rides_positive_fares
  CHECK (
    base_fare_cents >= 0
    AND addons_total_cents >= 0
    AND (agreed_fare_cents IS NULL OR agreed_fare_cents >= 0)
    AND (total_charged_cents IS NULL OR total_charged_cents >= 0)
  );

ALTER TABLE ride_bids
  ADD CONSTRAINT chk_ride_bids_positive_offer
  CHECK (offer_amount_cents > 0 AND eta_minutes >= 1);

-- Guarantees FX spread buffer is bounded (0% to 10%) and rate is positive
ALTER TABLE exchange_rate_config
  ADD CONSTRAINT chk_fx_valid_rate_and_spread
  CHECK (
    mid_market_rate > 0
    AND effective_rate > 0
    AND spread_buffer_bps >= 0
    AND spread_buffer_bps <= 1000
    AND base_currency <> quote_currency
  );

-- Guarantees driver wallet cannot go below negative overdraft cap (-$25 equivalent)
ALTER TABLE drivers
  ADD CONSTRAINT chk_driver_wallet_floor
  CHECK (wallet_usd_cents >= -2500 AND wallet_eur_cents >= -2500);

-- Guarantees valid WGS84 polygons on geofence_zones
ALTER TABLE geofence_zones
  ADD CONSTRAINT chk_geofence_valid_geom
  CHECK (ST_IsValid(boundary) AND ST_SRID(boundary) = 4326);
