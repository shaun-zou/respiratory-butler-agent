-- RE-03 回滚（演练/本地开发用；生产回滚仍按 docs/staging-runbook.md §6 快照恢复）。
-- 注意：本脚本只改 schema，不删除 drizzle 迁移记录；重新前滚见 scripts/db-rollback.ts --reapply。
DROP TABLE IF EXISTS "reminder_dispatch_records";
