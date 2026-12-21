-- RE-03 复核回滚（演练/本地开发用；生产回滚仍按 docs/staging-runbook.md §6 快照恢复）。
-- 只回滚 0009 新增的配额槽位表；0008 的表与列不动。
DROP TABLE IF EXISTS "reminder_quota_slots";
