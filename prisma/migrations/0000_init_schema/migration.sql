-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('USD', 'EUR');

-- CreateEnum
CREATE TYPE "AuthMethod" AS ENUM ('QR_GUEST_TOKEN', 'EMAIL_OTP', 'WHATSAPP_OTP', 'CONCIERGE_DISPATCH', 'OAUTH');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('GUEST', 'DRIVER', 'HOTEL_CONCIERGE', 'HOTEL_FINANCE', 'PLATFORM_ADMIN', 'DISPATCHER');

-- CreateEnum
CREATE TYPE "HotelStaffRole" AS ENUM ('CONCIERGE', 'FRONT_DESK', 'SECURITY', 'FINANCE_MANAGER', 'GENERAL_MANAGER');

-- CreateEnum
CREATE TYPE "TourismCorridor" AS ENUM ('HURGHADA', 'EL_GOUNA', 'SAHL_HASHEESH', 'MAKADI_BAY', 'SOMA_BAY', 'SAFAGA', 'EL_QUSEIR', 'MARSA_ALAM', 'WADI_EL_GEMAL', 'QENA_DENDERA', 'LUXOR', 'EDFU', 'KOM_OMBO', 'ASWAN', 'ABU_SIMBEL');

-- CreateEnum
CREATE TYPE "VehicleClass" AS ENUM ('COMFORT_SEDAN', 'VIP_LUXURY', 'FAMILY_VAN', 'ACCESSIBLE_VAN');

-- CreateEnum
CREATE TYPE "DriverVerificationStatus" AS ENUM ('PENDING_DOCS', 'BACKGROUND_CHECK', 'TOURISM_POLICE_CLEARED', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "GeofenceCategory" AS ENUM ('AIRPORT', 'RESORT_CLUSTER', 'CITY_HUB', 'HERITAGE_SITE', 'DESERT_HIGHWAY_CHECKPOINT');

-- CreateEnum
CREATE TYPE "RideMode" AS ENUM ('FIXED_TRANSFER', 'BIDDING_INTERCITY', 'CHAUFFEUR_CHARTER', 'SHARED_SHUTTLE');

-- CreateEnum
CREATE TYPE "RideStatus" AS ENUM ('DRAFT', 'QUOTED', 'BIDDING_OPEN', 'DRIVER_ASSIGNED', 'DRIVER_EN_ROUTE', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_DRIVER', 'CANCELLED_NO_SHOW', 'SOS_ACTIVE');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('STRIPE_CARD', 'HOTEL_ROOM_FOLIO', 'CASH_DRIVER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID', 'AUTHORIZED', 'CAPTURED', 'POSTED_TO_FOLIO', 'SETTLED_CASH', 'REFUNDED', 'FAILED');

-- CreateEnum
CREATE TYPE "BidStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SpokenLanguage" AS ENUM ('EN', 'DE', 'RU', 'IT', 'FR', 'AR');

-- CreateEnum
CREATE TYPE "AddonCategory" AS ENUM ('CHILD_SAFETY', 'SPORTS_EQUIPMENT', 'VIP_HOSPITALITY', 'ACCESSIBILITY', 'CONNECTIVITY');

-- CreateEnum
CREATE TYPE "PermitStatus" AS ENUM ('PENDING_UPLOAD', 'ENCRYPTED_STORED', 'MANIFEST_GENERATED', 'CLEARED_AT_CHECKPOINT', 'PURGED');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('RIDE_CHARGE', 'COMMISSION_PLATFORM', 'COMMISSION_HOTEL', 'DRIVER_PAYOUT', 'DRIVER_WALLET_TOPUP', 'HOTEL_FOLIO_SETTLEMENT', 'REFUND');

-- CreateEnum
CREATE TYPE "LedgerDirection" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'DISPUTED', 'OVERDUE');

-- CreateEnum
CREATE TYPE "SosStatus" AS ENUM ('TRIGGERED', 'ACKNOWLEDGED_DISPATCH', 'RESCUE_EN_ROUTE', 'RESOLVED', 'FALSE_ALARM');

-- CreateTable
CREATE TABLE "hotels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "brand_group" VARCHAR(120),
    "corridor" "TourismCorridor" NOT NULL,
    "star_rating" INTEGER NOT NULL DEFAULT 5,
    "address" TEXT NOT NULL,
    "qr_access_token" VARCHAR(128) NOT NULL,
    "location" geometry(Point, 4326) NOT NULL,
    "gate_pickup_point" geometry(Point, 4326),
    "geofence_zone_id" UUID,
    "billing_currency" "Currency" NOT NULL DEFAULT 'EUR',
    "commission_rate_bps" INTEGER NOT NULL DEFAULT 1200,
    "allow_room_folio_charge" BOOLEAN NOT NULL DEFAULT true,
    "max_room_folio_ride_cents" INTEGER NOT NULL DEFAULT 150000,
    "pms_webhook_url" VARCHAR(512),
    "pms_api_key_encrypted" TEXT,
    "finance_contact_email" VARCHAR(255) NOT NULL,
    "security_hotline" VARCHAR(40) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_staff" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "hotel_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "staff_role" "HotelStaffRole" NOT NULL,
    "employee_code" VARCHAR(40),
    "can_dispatch" BOOLEAN NOT NULL DEFAULT true,
    "can_view_folio" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotel_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "role" "UserRole" NOT NULL DEFAULT 'GUEST',
    "full_name" VARCHAR(160) NOT NULL,
    "email" VARCHAR(255),
    "whatsapp_phone" VARCHAR(32),
    "guest_session_token" VARCHAR(128),
    "auth_method" "AuthMethod" NOT NULL DEFAULT 'QR_GUEST_TOKEN',
    "preferred_currency" "Currency" NOT NULL DEFAULT 'USD',
    "preferred_language" "SpokenLanguage" NOT NULL DEFAULT 'EN',
    "bound_hotel_id" UUID,
    "bound_room_number" VARCHAR(24),
    "stripe_customer_id" VARCHAR(128),
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "last_active_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "national_id_hash" VARCHAR(128) NOT NULL,
    "tourism_license_number" VARCHAR(64) NOT NULL,
    "license_expires_at" TIMESTAMP(3) NOT NULL,
    "verification_status" "DriverVerificationStatus" NOT NULL DEFAULT 'PENDING_DOCS',
    "spoken_languages" "SpokenLanguage"[],
    "home_corridor" "TourismCorridor" NOT NULL,
    "is_online" BOOLEAN NOT NULL DEFAULT false,
    "is_available_for_bidding" BOOLEAN NOT NULL DEFAULT true,
    "current_location" geometry(Point, 4326),
    "location_updated_at" TIMESTAMP(3),
    "rating_avg" DECIMAL(3,2) NOT NULL DEFAULT 5.00,
    "total_trips" INTEGER NOT NULL DEFAULT 0,
    "wallet_usd_cents" INTEGER NOT NULL DEFAULT 0,
    "wallet_eur_cents" INTEGER NOT NULL DEFAULT 0,
    "min_required_wallet_usd_cents" INTEGER NOT NULL DEFAULT 5000,
    "commission_rate_bps" INTEGER NOT NULL DEFAULT 1500,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "driver_id" UUID NOT NULL,
    "vehicle_class" "VehicleClass" NOT NULL,
    "make" VARCHAR(64) NOT NULL,
    "model" VARCHAR(64) NOT NULL,
    "year" INTEGER NOT NULL,
    "color" VARCHAR(40) NOT NULL,
    "plate_number" VARCHAR(32) NOT NULL,
    "tourism_plate_code" VARCHAR(32),
    "passenger_capacity" INTEGER NOT NULL DEFAULT 4,
    "luggage_capacity" INTEGER NOT NULL DEFAULT 3,
    "has_wheelchair_ramp" BOOLEAN NOT NULL DEFAULT false,
    "has_diving_rack" BOOLEAN NOT NULL DEFAULT false,
    "photo_urls" TEXT[],
    "insurance_expires_at" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geofence_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(140) NOT NULL,
    "corridor" "TourismCorridor" NOT NULL,
    "category" "GeofenceCategory" NOT NULL,
    "iata_code" VARCHAR(8),
    "boundary" geometry(MultiPolygon, 4326) NOT NULL,
    "centroid" geometry(Point, 4326) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "requires_permit" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "geofence_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zone_pricing_matrix" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "origin_zone_id" UUID NOT NULL,
    "destination_zone_id" UUID NOT NULL,
    "vehicle_class" "VehicleClass" NOT NULL,
    "fixed_price_usd_cents" INTEGER NOT NULL,
    "fixed_price_eur_cents" INTEGER NOT NULL,
    "estimated_distance_km" DECIMAL(8,2) NOT NULL,
    "estimated_duration_min" INTEGER NOT NULL,
    "min_bid_usd_cents" INTEGER,
    "max_bid_usd_cents" INTEGER,
    "min_bid_eur_cents" INTEGER,
    "max_bid_eur_cents" INTEGER,
    "is_bidirectional" BOOLEAN NOT NULL DEFAULT true,
    "requires_permit" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zone_pricing_matrix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rides" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_ref" VARCHAR(24) NOT NULL,
    "mode" "RideMode" NOT NULL,
    "status" "RideStatus" NOT NULL DEFAULT 'QUOTED',
    "currency" "Currency" NOT NULL,
    "guest_id" UUID NOT NULL,
    "dispatched_by_user_id" UUID,
    "hotel_id" UUID,
    "room_number" VARCHAR(24),
    "driver_id" UUID,
    "vehicle_id" UUID,
    "vehicle_class" "VehicleClass" NOT NULL,
    "pickup_address" VARCHAR(300) NOT NULL,
    "pickup_point" geometry(Point, 4326) NOT NULL,
    "pickup_zone_id" UUID,
    "dropoff_address" VARCHAR(300) NOT NULL,
    "dropoff_point" geometry(Point, 4326) NOT NULL,
    "dropoff_zone_id" UUID,
    "estimated_distance_km" DECIMAL(8,2) NOT NULL,
    "estimated_duration_min" INTEGER NOT NULL,
    "flight_number" VARCHAR(16),
    "flight_scheduled_arrival" TIMESTAMP(3),
    "flight_adjusted_arrival" TIMESTAMP(3),
    "meet_and_greet_sign" VARCHAR(120),
    "charter_hours" INTEGER,
    "scheduled_pickup_at" TIMESTAMP(3),
    "base_fare_cents" INTEGER NOT NULL,
    "addons_total_cents" INTEGER NOT NULL DEFAULT 0,
    "proposed_fare_cents" INTEGER,
    "recommended_min_cents" INTEGER,
    "recommended_max_cents" INTEGER,
    "agreed_fare_cents" INTEGER,
    "waiting_fee_cents" INTEGER NOT NULL DEFAULT 0,
    "total_charged_cents" INTEGER,
    "driver_net_cents" INTEGER,
    "hotel_commission_cents" INTEGER,
    "platform_commission_cents" INTEGER,
    "fx_rate_snapshot" DECIMAL(12,6),
    "payment_method" "PaymentMethod" NOT NULL,
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "requires_checkpoint_permit" BOOLEAN NOT NULL DEFAULT false,
    "bidding_expires_at" TIMESTAMP(3),
    "accepted_bid_id" UUID,
    "passenger_count" INTEGER NOT NULL DEFAULT 1,
    "luggage_count" INTEGER NOT NULL DEFAULT 1,
    "notes" TEXT,
    "driver_assigned_at" TIMESTAMP(3),
    "driver_arrived_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_bids" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "offer_amount_cents" INTEGER NOT NULL,
    "eta_minutes" INTEGER NOT NULL,
    "driver_rating_snap" DECIMAL(3,2) NOT NULL,
    "spoken_languages_snap" "SpokenLanguage"[],
    "vehicle_model_snap" VARCHAR(128) NOT NULL,
    "vehicle_photos_snap" TEXT[],
    "driver_note" VARCHAR(240),
    "status" "BidStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ride_bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_addons" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(48) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "category" "AddonCategory" NOT NULL,
    "price_usd_cents" INTEGER NOT NULL,
    "price_eur_cents" INTEGER NOT NULL,
    "max_quantity" INTEGER NOT NULL DEFAULT 3,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ride_addons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ride_selected_addons" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID NOT NULL,
    "addon_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "currency" "Currency" NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "total_cents" INTEGER NOT NULL,

    CONSTRAINT "ride_selected_addons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkpoint_permits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID NOT NULL,
    "highway_corridor" VARCHAR(80) NOT NULL,
    "passenger_full_name" VARCHAR(160) NOT NULL,
    "nationality" VARCHAR(64) NOT NULL,
    "passport_number_hash" VARCHAR(128) NOT NULL,
    "encrypted_storage_key" VARCHAR(512) NOT NULL,
    "encrypted_data_key" TEXT NOT NULL,
    "encryption_iv" VARCHAR(64) NOT NULL,
    "encryption_auth_tag" VARCHAR(64) NOT NULL,
    "manifest_reference_code" VARCHAR(64),
    "status" "PermitStatus" NOT NULL DEFAULT 'ENCRYPTED_STORED',
    "purge_scheduled_at" TIMESTAMP(3) NOT NULL,
    "purged_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checkpoint_permits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID,
    "user_id" UUID,
    "hotel_invoice_id" UUID,
    "type" "TransactionType" NOT NULL,
    "payment_method" "PaymentMethod",
    "currency" "Currency" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "fx_rate_applied" DECIMAL(12,6),
    "external_provider_ref" VARCHAR(128),
    "idempotency_key" VARCHAR(128) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_ledger" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "driver_id" UUID NOT NULL,
    "ride_id" UUID,
    "currency" "Currency" NOT NULL,
    "direction" "LedgerDirection" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "balance_after_cents" INTEGER NOT NULL,
    "reason_code" VARCHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "description" VARCHAR(255),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wallet_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rate_config" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "base_currency" "Currency" NOT NULL,
    "quote_currency" "Currency" NOT NULL,
    "mid_market_rate" DECIMAL(12,6) NOT NULL,
    "spread_buffer_bps" INTEGER NOT NULL DEFAULT 150,
    "effective_rate" DECIMAL(12,6) NOT NULL,
    "provider_source" VARCHAR(64) NOT NULL DEFAULT 'ECB_OPENEXCHANGE',
    "auto_sync_enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_admin_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exchange_rate_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hotel_invoices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "hotel_id" UUID NOT NULL,
    "invoice_number" VARCHAR(48) NOT NULL,
    "billing_period_start" TIMESTAMP(3) NOT NULL,
    "billing_period_end" TIMESTAMP(3) NOT NULL,
    "currency" "Currency" NOT NULL,
    "gross_room_folio_cents" INTEGER NOT NULL,
    "hotel_commission_cents" INTEGER NOT NULL,
    "net_payable_by_hotel_cents" INTEGER NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "pdf_storage_url" VARCHAR(512),
    "due_at" TIMESTAMP(3) NOT NULL,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hotel_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shuttle_schedules" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "route_name" VARCHAR(140) NOT NULL,
    "origin_hotel_id" UUID,
    "origin_corridor" "TourismCorridor" NOT NULL,
    "destination_corridor" "TourismCorridor" NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "departure_at" TIMESTAMP(3) NOT NULL,
    "total_seats" INTEGER NOT NULL,
    "available_seats" INTEGER NOT NULL,
    "seat_price_usd_cents" INTEGER NOT NULL,
    "seat_price_eur_cents" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shuttle_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shuttle_bookings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "schedule_id" UUID NOT NULL,
    "guest_id" UUID NOT NULL,
    "seats_booked" INTEGER NOT NULL DEFAULT 1,
    "currency" "Currency" NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "payment_status" "PaymentStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shuttle_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_telemetry_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "client_event_id" VARCHAR(64) NOT NULL,
    "driver_id" UUID NOT NULL,
    "ride_id" UUID,
    "seq_number" INTEGER NOT NULL,
    "event_type" VARCHAR(40) NOT NULL,
    "point" geometry(Point, 4326) NOT NULL,
    "speed_kmh" DECIMAL(5,2),
    "heading_deg" INTEGER,
    "offline_queued" BOOLEAN NOT NULL DEFAULT false,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB,

    CONSTRAINT "driver_telemetry_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sos_incidents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID NOT NULL,
    "driver_id" UUID,
    "triggered_by_user_id" UUID NOT NULL,
    "location" geometry(Point, 4326) NOT NULL,
    "status" "SosStatus" NOT NULL DEFAULT 'TRIGGERED',
    "notified_hotel_staff" BOOLEAN NOT NULL DEFAULT false,
    "notified_dispatch" BOOLEAN NOT NULL DEFAULT false,
    "nearby_rescue_drivers" INTEGER NOT NULL DEFAULT 0,
    "resolution_notes" TEXT,
    "triggered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "sos_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hotels_code_key" ON "hotels"("code");

-- CreateIndex
CREATE UNIQUE INDEX "hotels_qr_access_token_key" ON "hotels"("qr_access_token");

-- CreateIndex
CREATE INDEX "hotels_corridor_idx" ON "hotels"("corridor");

-- CreateIndex
CREATE INDEX "hotels_qr_access_token_idx" ON "hotels"("qr_access_token");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_staff_user_id_key" ON "hotel_staff"("user_id");

-- CreateIndex
CREATE INDEX "hotel_staff_hotel_id_staff_role_idx" ON "hotel_staff"("hotel_id", "staff_role");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_guest_session_token_key" ON "users"("guest_session_token");

-- CreateIndex
CREATE UNIQUE INDEX "users_stripe_customer_id_key" ON "users"("stripe_customer_id");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_bound_hotel_id_bound_room_number_idx" ON "users"("bound_hotel_id", "bound_room_number");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_national_id_hash_key" ON "drivers"("national_id_hash");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_tourism_license_number_key" ON "drivers"("tourism_license_number");

-- CreateIndex
CREATE INDEX "drivers_is_online_home_corridor_idx" ON "drivers"("is_online", "home_corridor");

-- CreateIndex
CREATE INDEX "drivers_verification_status_idx" ON "drivers"("verification_status");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_plate_number_key" ON "vehicles"("plate_number");

-- CreateIndex
CREATE INDEX "vehicles_driver_id_is_active_idx" ON "vehicles"("driver_id", "is_active");

-- CreateIndex
CREATE INDEX "vehicles_vehicle_class_idx" ON "vehicles"("vehicle_class");

-- CreateIndex
CREATE UNIQUE INDEX "geofence_zones_code_key" ON "geofence_zones"("code");

-- CreateIndex
CREATE INDEX "geofence_zones_corridor_category_idx" ON "geofence_zones"("corridor", "category");

-- CreateIndex
CREATE INDEX "zone_pricing_matrix_origin_zone_id_destination_zone_id_idx" ON "zone_pricing_matrix"("origin_zone_id", "destination_zone_id");

-- CreateIndex
CREATE UNIQUE INDEX "zone_pricing_matrix_origin_zone_id_destination_zone_id_vehi_key" ON "zone_pricing_matrix"("origin_zone_id", "destination_zone_id", "vehicle_class");

-- CreateIndex
CREATE UNIQUE INDEX "rides_booking_ref_key" ON "rides"("booking_ref");

-- CreateIndex
CREATE UNIQUE INDEX "rides_accepted_bid_id_key" ON "rides"("accepted_bid_id");

-- CreateIndex
CREATE INDEX "rides_status_mode_idx" ON "rides"("status", "mode");

-- CreateIndex
CREATE INDEX "rides_guest_id_created_at_idx" ON "rides"("guest_id", "created_at");

-- CreateIndex
CREATE INDEX "rides_hotel_id_status_idx" ON "rides"("hotel_id", "status");

-- CreateIndex
CREATE INDEX "rides_driver_id_status_idx" ON "rides"("driver_id", "status");

-- CreateIndex
CREATE INDEX "ride_bids_ride_id_status_idx" ON "ride_bids"("ride_id", "status");

-- CreateIndex
CREATE INDEX "ride_bids_driver_id_ride_id_idx" ON "ride_bids"("driver_id", "ride_id");

-- CreateIndex
CREATE UNIQUE INDEX "ride_addons_code_key" ON "ride_addons"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ride_selected_addons_ride_id_addon_id_key" ON "ride_selected_addons"("ride_id", "addon_id");

-- CreateIndex
CREATE INDEX "checkpoint_permits_status_purge_scheduled_at_idx" ON "checkpoint_permits"("status", "purge_scheduled_at");

-- CreateIndex
CREATE INDEX "checkpoint_permits_ride_id_idx" ON "checkpoint_permits"("ride_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_external_provider_ref_key" ON "transactions"("external_provider_ref");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_idempotency_key_key" ON "transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "transactions_ride_id_type_idx" ON "transactions"("ride_id", "type");

-- CreateIndex
CREATE INDEX "transactions_hotel_invoice_id_idx" ON "transactions"("hotel_invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_ledger_idempotency_key_key" ON "wallet_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "wallet_ledger_driver_id_currency_created_at_idx" ON "wallet_ledger"("driver_id", "currency", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rate_config_base_currency_quote_currency_key" ON "exchange_rate_config"("base_currency", "quote_currency");

-- CreateIndex
CREATE UNIQUE INDEX "hotel_invoices_invoice_number_key" ON "hotel_invoices"("invoice_number");

-- CreateIndex
CREATE INDEX "hotel_invoices_hotel_id_billing_period_start_idx" ON "hotel_invoices"("hotel_id", "billing_period_start");

-- CreateIndex
CREATE INDEX "shuttle_schedules_origin_corridor_destination_corridor_depa_idx" ON "shuttle_schedules"("origin_corridor", "destination_corridor", "departure_at");

-- CreateIndex
CREATE INDEX "shuttle_bookings_schedule_id_idx" ON "shuttle_bookings"("schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "driver_telemetry_logs_client_event_id_key" ON "driver_telemetry_logs"("client_event_id");

-- CreateIndex
CREATE INDEX "driver_telemetry_logs_ride_id_seq_number_idx" ON "driver_telemetry_logs"("ride_id", "seq_number");

-- CreateIndex
CREATE INDEX "driver_telemetry_logs_driver_id_recorded_at_idx" ON "driver_telemetry_logs"("driver_id", "recorded_at");

-- CreateIndex
CREATE INDEX "sos_incidents_status_triggered_at_idx" ON "sos_incidents"("status", "triggered_at");

-- AddForeignKey
ALTER TABLE "hotels" ADD CONSTRAINT "hotels_geofence_zone_id_fkey" FOREIGN KEY ("geofence_zone_id") REFERENCES "geofence_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_staff" ADD CONSTRAINT "hotel_staff_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_staff" ADD CONSTRAINT "hotel_staff_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_pricing_matrix" ADD CONSTRAINT "zone_pricing_matrix_origin_zone_id_fkey" FOREIGN KEY ("origin_zone_id") REFERENCES "geofence_zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zone_pricing_matrix" ADD CONSTRAINT "zone_pricing_matrix_destination_zone_id_fkey" FOREIGN KEY ("destination_zone_id") REFERENCES "geofence_zones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_dispatched_by_user_id_fkey" FOREIGN KEY ("dispatched_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_pickup_zone_id_fkey" FOREIGN KEY ("pickup_zone_id") REFERENCES "geofence_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rides" ADD CONSTRAINT "rides_dropoff_zone_id_fkey" FOREIGN KEY ("dropoff_zone_id") REFERENCES "geofence_zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_bids" ADD CONSTRAINT "ride_bids_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_bids" ADD CONSTRAINT "ride_bids_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_bids" ADD CONSTRAINT "ride_bids_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_selected_addons" ADD CONSTRAINT "ride_selected_addons_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ride_selected_addons" ADD CONSTRAINT "ride_selected_addons_addon_id_fkey" FOREIGN KEY ("addon_id") REFERENCES "ride_addons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoint_permits" ADD CONSTRAINT "checkpoint_permits_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_hotel_invoice_id_fkey" FOREIGN KEY ("hotel_invoice_id") REFERENCES "hotel_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_ledger" ADD CONSTRAINT "wallet_ledger_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_ledger" ADD CONSTRAINT "wallet_ledger_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hotel_invoices" ADD CONSTRAINT "hotel_invoices_hotel_id_fkey" FOREIGN KEY ("hotel_id") REFERENCES "hotels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shuttle_schedules" ADD CONSTRAINT "shuttle_schedules_origin_hotel_id_fkey" FOREIGN KEY ("origin_hotel_id") REFERENCES "hotels"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shuttle_schedules" ADD CONSTRAINT "shuttle_schedules_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shuttle_bookings" ADD CONSTRAINT "shuttle_bookings_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "shuttle_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shuttle_bookings" ADD CONSTRAINT "shuttle_bookings_guest_id_fkey" FOREIGN KEY ("guest_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_telemetry_logs" ADD CONSTRAINT "driver_telemetry_logs_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_telemetry_logs" ADD CONSTRAINT "driver_telemetry_logs_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sos_incidents" ADD CONSTRAINT "sos_incidents_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sos_incidents" ADD CONSTRAINT "sos_incidents_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
