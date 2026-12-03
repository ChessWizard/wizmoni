-- Metric history moves out of the Prisma-managed tables into the `wizmoni_metrics` schema,
-- which the metric store creates, partitions and versions at startup. The old table moves
-- there as `legacy_frames`; the store copies its rows into the raw tier and then drops it.
CREATE SCHEMA IF NOT EXISTS "wizmoni_metrics";

ALTER TABLE "MetricFrame" DROP CONSTRAINT IF EXISTS "MetricFrame_resourceId_fkey";

ALTER TABLE "MetricFrame" SET SCHEMA "wizmoni_metrics";

ALTER TABLE "wizmoni_metrics"."MetricFrame" RENAME TO "legacy_frames";
