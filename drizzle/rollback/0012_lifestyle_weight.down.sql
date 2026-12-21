-- 回滚 0012（DATA-03 增补：体重序列）
-- 只删本迁移新增的表；不影响 0011 的五张生活方式表。
DROP TABLE IF EXISTS "lifestyle_weight_records";
