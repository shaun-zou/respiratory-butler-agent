-- BE-07 增补（0013）：断签/暂停恢复询问的服务端确认留痕（FR-LIFE-06）
-- 范围：
-- 1) 新增 lifestyle_engagement_acks：用户对低压询问的确认只做一次，不靠前端本地状态；
-- 2) lifestyle_plans 增加 revision_history：按 revision 追加元数据快照，支持恢复指定 targetRevision；
--    既有 previous_snapshot 保持不变（上一版一键恢复仍走它）。
-- 幂等键：acks 用 (user_id, plan_id, plan_revision, kind)，并发同键由唯一索引兜底。
-- 只做加法：不改 0000–0012 任何历史迁移；回滚见 drizzle/rollback/0013_lifestyle_engagement_ack.down.sql。
CREATE TABLE IF NOT EXISTS "lifestyle_engagement_acks" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_id" integer NOT NULL,
	"plan_revision" integer NOT NULL,
	"kind" text NOT NULL,
	"ack_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lifestyle_ack_kind_check" CHECK ("kind" IN ('interruption_skip','pause_resume'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_ack_user_plan_revision_kind" ON "lifestyle_engagement_acks" USING btree ("user_id","plan_id","plan_revision","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_ack_user_created" ON "lifestyle_engagement_acks" USING btree ("user_id","created_at");--> statement-breakpoint
ALTER TABLE "lifestyle_plans" ADD COLUMN IF NOT EXISTS "revision_history" jsonb DEFAULT '[]'::jsonb NOT NULL;
