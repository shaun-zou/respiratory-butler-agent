-- DATA-01 首批回滚（演练/本地开发用；生产回滚仍按 docs/staging-runbook.md §6 快照恢复）。
-- 顺序：先删子表 follow_up_records，再删 follow_up_plans，最后删 chronic_tags。
-- 注意：本脚本只改 schema，不删除 drizzle 迁移记录；重新前滚见 scripts/db-rollback.ts --reapply。
DROP TABLE IF EXISTS "follow_up_records";
--> statement-breakpoint
DROP TABLE IF EXISTS "follow_up_plans";
--> statement-breakpoint
DROP TABLE IF EXISTS "chronic_tags";
