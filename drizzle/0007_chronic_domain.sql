-- DATA-01 首批：慢病域数据模型（FR-CHR-01/02/03）
-- 范围：合并症标签、随访计划、随访执行与小结；用药/医嘱/耗材为次批（M2-4），本迁移不建表。
-- 口径：只做加法（新增表/索引），旧版本向前兼容；无姓名/手机号/证件号/地址等身份字段。
-- 回滚：drizzle/rollback/0007_chronic_domain.down.sql（演练用，生产回滚仍按 staging-runbook §6 快照）。
CREATE TABLE IF NOT EXISTS "chronic_tags" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"tag" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"source_note" text,
	"not_diagnosis" boolean DEFAULT true NOT NULL,
	"candidate_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "chronic_tag_user_tag" ON "chronic_tags" USING btree ("user_id","tag");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chronic_tag_user_status" ON "chronic_tags" USING btree ("user_id","status");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "follow_up_plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_key" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"owner" text NOT NULL,
	"channel" text NOT NULL,
	"cadence_days" integer NOT NULL,
	"content_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk_tier" text,
	"next_due_date" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paused_at" timestamp with time zone,
	"frozen_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "follow_up_plan_user_key" ON "follow_up_plans" USING btree ("user_id","plan_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_up_plan_user_status" ON "follow_up_plans" USING btree ("user_id","status");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "follow_up_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_id" integer NOT NULL,
	"due_date" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"summary" jsonb,
	"needs_manual_review" boolean DEFAULT false NOT NULL,
	"escalated" boolean DEFAULT false NOT NULL,
	"data_window" jsonb,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "follow_up_record_plan_due" ON "follow_up_records" USING btree ("plan_id","due_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "follow_up_record_user_status" ON "follow_up_records" USING btree ("user_id","status");
