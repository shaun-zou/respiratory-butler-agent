-- 回滚 0010（RE-03 复核 P2-1）：删除提醒落库表的抑制原因列
-- 历史行在 0010 之前没有该列，删除不影响 delivered / recorded / missing 三种动作的判定与计数。
ALTER TABLE "reminder_dispatch_records" DROP COLUMN IF EXISTS "suppress_reason";
