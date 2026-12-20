-- BE-02 复核 P1：0005 曾被就地改写，已跑过旧 0005 的库不会重跑，唯一索引会缺失、
-- 并发去重静默失效。本迁移对「旧 0005（spo2_link_key_decided 普通索引）」与
-- 「改写版 0005（spo2_link_dedupe 唯一索引）」两条历史路径都做收敛：
--   1) 先清理潜在重复 dedupe_key（保留一条：优先 delivered=true，其次最早 decided_at/id）；
--   2) 丢弃旧的普通索引与可能存在的旧唯一索引；
--   3) 重建 spo2_link_dedupe 唯一索引（dedupe_key）。
-- 同一治疗夜永久只触达一次：minutes / 阈值不变，只收敛落库去重口径。
DELETE FROM "spo2_link_records" AS a
USING "spo2_link_records" AS b
WHERE a."dedupe_key" = b."dedupe_key"
	AND (
		(a."delivered" = false AND b."delivered" = true)
		OR (
			a."delivered" = b."delivered"
			AND (
				a."decided_at" > b."decided_at"
				OR (a."decided_at" = b."decided_at" AND a."id" > b."id")
			)
		)
	);
--> statement-breakpoint
DROP INDEX IF EXISTS "spo2_link_key_decided";--> statement-breakpoint
DROP INDEX IF EXISTS "spo2_link_dedupe";--> statement-breakpoint
CREATE UNIQUE INDEX "spo2_link_dedupe" ON "spo2_link_records" USING btree ("dedupe_key");
