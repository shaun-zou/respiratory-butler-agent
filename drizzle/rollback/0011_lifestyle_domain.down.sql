-- DATA-03 回滚（演练/本地开发用；生产回滚仍按 docs/staging-runbook.md §6 快照恢复）。
-- 顺序：先删打卡与微任务，再删归因，最后删计划与因素，避免误留孤儿数据。
-- 注意：本脚本只改 schema，不删除 drizzle 迁移记录；重新前滚见 scripts/db-rollback.ts --reapply。
DROP TABLE IF EXISTS "lifestyle_checkins";
--> statement-breakpoint
DROP TABLE IF EXISTS "lifestyle_tasks";
--> statement-breakpoint
DROP TABLE IF EXISTS "lifestyle_attributions";
--> statement-breakpoint
DROP TABLE IF EXISTS "lifestyle_plans";
--> statement-breakpoint
DROP TABLE IF EXISTS "lifestyle_factors";
