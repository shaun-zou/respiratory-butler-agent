-- RE-03 复核收口（M2-3 复核 P1-2）：配额槽位占用表
-- 只做加法：新增配额槽位表与唯一索引；不改历史迁移 0000–0008，也不改 0008 已建表的列。
-- 回滚见 drizzle/rollback/0009_reminder_quota_slots.down.sql。
CREATE TABLE IF NOT EXISTS "reminder_quota_slots" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"local_date" text NOT NULL,
	"slot_kind" text NOT NULL,
	"slot_no" integer NOT NULL,
	"dedupe_key" text,
	"claimed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reminder_quota_slot_unique" ON "reminder_quota_slots" USING btree ("user_id","local_date","slot_kind","slot_no");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reminder_quota_slot_user_day" ON "reminder_quota_slots" USING btree ("user_id","local_date");
