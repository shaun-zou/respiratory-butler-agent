-- RE-03 提醒强度与频控落库（M2-3；FR-MON-08/09、§7.4）
-- 口径：只做加法（新增表/索引），不改历史迁移与既有表；无姓名/手机号等身份字段。
-- 去重键 userId|type|nightDate|localDate|window 唯一，重复/并发同键只落 1 行。
-- 回滚：drizzle/rollback/0008_reminder_dispatch.down.sql（演练用，生产回滚仍按 staging-runbook §6 快照）。
CREATE TABLE IF NOT EXISTS "reminder_dispatch_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"alert_type" text NOT NULL,
	"alert_level" text NOT NULL,
	"night_date" text NOT NULL,
	"local_date" text NOT NULL,
	"window" text NOT NULL,
	"intensity" text NOT NULL,
	"decision" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule_version" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reminder_dispatch_dedupe" ON "reminder_dispatch_records" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reminder_dispatch_user_day" ON "reminder_dispatch_records" USING btree ("user_id","local_date");
