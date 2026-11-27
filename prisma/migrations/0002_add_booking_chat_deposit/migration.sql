-- CreateEnum
CREATE TYPE "ChatChannelType" AS ENUM ('GUEST_PLATFORM', 'GUEST_DRIVER', 'DRIVER_PLATFORM');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "RideStatus" ADD VALUE 'PENDING_DEPOSIT';
ALTER TYPE "RideStatus" ADD VALUE 'DEPOSIT_PAID';

-- DropIndex
DROP INDEX "idx_telemetry_logs_point_gist";

-- DropIndex
DROP INDEX "idx_geofence_zones_boundary_gist";

-- DropIndex
DROP INDEX "idx_geofence_zones_centroid_gist";

-- DropIndex
DROP INDEX "idx_hotels_gate_pickup_gist";

-- DropIndex
DROP INDEX "idx_hotels_location_gist";

-- DropIndex
DROP INDEX "idx_rides_dropoff_point_gist";

-- DropIndex
DROP INDEX "idx_rides_pickup_point_gist";

-- DropIndex
DROP INDEX "idx_sos_incidents_location_gist";

-- AlterTable
ALTER TABLE "rides" ADD COLUMN     "deposit_amount_cents" INTEGER,
ADD COLUMN     "deposit_paid_at" TIMESTAMP(3),
ADD COLUMN     "deposit_stripe_intent_id" VARCHAR(128),
ADD COLUMN     "free_cancel_deadline" TIMESTAMP(3),
ADD COLUMN     "refund_amount_cents" INTEGER,
ADD COLUMN     "remainder_amount_cents" INTEGER,
ADD COLUMN     "remainder_paid_at" TIMESTAMP(3),
ADD COLUMN     "remainder_stripe_intent_id" VARCHAR(128);

-- CreateTable
CREATE TABLE "chat_channels" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ride_id" UUID NOT NULL,
    "channel_type" "ChatChannelType" NOT NULL,
    "guest_id" UUID NOT NULL,
    "driver_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "chat_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "channel_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "sender_role" "UserRole" NOT NULL,
    "message_text" TEXT NOT NULL,
    "attachment_url" VARCHAR(512),
    "translated_text" TEXT,
    "target_language" "SpokenLanguage",
    "read_at" TIMESTAMP(3),
    "flagged_by_moderation" BOOLEAN NOT NULL DEFAULT false,
    "flag_reason" VARCHAR(255),
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_config" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(64) NOT NULL,
    "value" TEXT NOT NULL,
    "description" VARCHAR(255),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chat_channels_guest_id_idx" ON "chat_channels"("guest_id");

-- CreateIndex
CREATE INDEX "chat_channels_driver_id_idx" ON "chat_channels"("driver_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_channels_ride_id_channel_type_key" ON "chat_channels"("ride_id", "channel_type");

-- CreateIndex
CREATE INDEX "chat_messages_channel_id_sent_at_idx" ON "chat_messages"("channel_id", "sent_at");

-- CreateIndex
CREATE INDEX "chat_messages_sender_id_idx" ON "chat_messages"("sender_id");

-- CreateIndex
CREATE INDEX "chat_messages_flagged_by_moderation_idx" ON "chat_messages"("flagged_by_moderation");

-- CreateIndex
CREATE UNIQUE INDEX "platform_config_key_key" ON "platform_config"("key");

-- AddForeignKey
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_ride_id_fkey" FOREIGN KEY ("ride_id") REFERENCES "rides"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "chat_channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
