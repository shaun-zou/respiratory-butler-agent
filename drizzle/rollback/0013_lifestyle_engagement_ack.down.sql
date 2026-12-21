-- 回滚 0013（BE-07 增补：询问确认留痕 + 计划版本历史）
-- 只删本迁移新增的表与列；不影响 0011/0012 的生活方式六表与体重序列。
DROP TABLE IF EXISTS "lifestyle_engagement_acks";
--> statement-breakpoint
ALTER TABLE "lifestyle_plans" DROP COLUMN IF EXISTS "revision_history";
