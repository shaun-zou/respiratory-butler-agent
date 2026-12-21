-- RE-03 复核（M2-3 P2-1）：提醒落库补齐「抑制原因」，重放可追溯 not_penetrable / silent / missing
-- 只做加法：给 0008 已建表加一列（可空，历史行回填 null 表示「未记录」）；不改 0000–0009 任何历史迁移。
-- 回滚见 drizzle/rollback/0010_reminder_suppress_reason.down.sql。
ALTER TABLE "reminder_dispatch_records" ADD COLUMN IF NOT EXISTS "suppress_reason" text;
