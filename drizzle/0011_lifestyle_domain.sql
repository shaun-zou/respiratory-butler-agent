-- DATA-03：生活方式 P1 数据模型（FR-LIFE-01~13）
-- 范围：因素选择、周计划、微任务、打卡、归因/阶段复盘五张表；不新增界面、不新增推送。
-- 口径：只做加法（新增表/索引），不改 0000–0010 任何历史迁移；旧版本应用不认识新表，可先回退应用。
-- 缺失一律 null：信号、有效晚数、排序、能力级、样本晚数等未评估/无数据时写 null，不写 0 或空串。
-- 幂等：因素 (user_id, factor)、计划 (user_id, week_start)、微任务 (plan_id, plan_revision, task_key)、
--       打卡 (task_id, checkin_date)、归因 attribution_key 均由唯一索引兜底。
-- 计划 ≤3 微任务：服务层强校验，数据库用 task_count CHECK 0..3 兜底（真实任务以 lifestyle_tasks 为准）。
-- 回滚：drizzle/rollback/0011_lifestyle_domain.down.sql（演练用，生产回滚仍按 staging-runbook §6 快照）。
CREATE TABLE IF NOT EXISTS "lifestyle_factors" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"factor" text NOT NULL,
	"role" text NOT NULL,
	"signal" text,
	"evidence_nights" integer,
	"actionable" boolean,
	"rank" integer,
	"selection_reason" text,
	"source" text,
	"doctor_priority" boolean DEFAULT false NOT NULL,
	"excluded_until" text,
	"excluded_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_factor_user_factor" ON "lifestyle_factors" USING btree ("user_id","factor");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_factor_user_role" ON "lifestyle_factors" USING btree ("user_id","role");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lifestyle_plans" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"week_start" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"primary_factor" text,
	"observation_factors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"selection_reason" text,
	"parked_note" text,
	"ability_level" integer,
	"revision" integer DEFAULT 1 NOT NULL,
	"adjustment_reason" text,
	"task_count" integer DEFAULT 0 NOT NULL,
	"previous_snapshot" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paused_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lifestyle_plan_task_count_check" CHECK ("task_count" >= 0 AND "task_count" <= 3),
	CONSTRAINT "lifestyle_plan_ability_level_check" CHECK ("ability_level" IS NULL OR ("ability_level" BETWEEN 1 AND 3))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_plan_user_week" ON "lifestyle_plans" USING btree ("user_id","week_start");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_plan_user_status" ON "lifestyle_plans" USING btree ("user_id","status");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lifestyle_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_id" integer NOT NULL,
	"plan_revision" integer NOT NULL,
	"task_key" text NOT NULL,
	"factor" text NOT NULL,
	"action_text" text NOT NULL,
	"ability_level" integer,
	"estimated_minutes" integer,
	"time_anchor" text,
	"completion_standard" text,
	"fallback_action" text,
	"requires_items" boolean,
	"item_type" text,
	"library_task_key" text,
	"status" text DEFAULT 'active' NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lifestyle_task_ability_level_check" CHECK ("ability_level" IS NULL OR ("ability_level" BETWEEN 1 AND 3))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_task_plan_revision_key" ON "lifestyle_tasks" USING btree ("plan_id","plan_revision","task_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_task_user_factor" ON "lifestyle_tasks" USING btree ("user_id","factor");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_task_plan_revision" ON "lifestyle_tasks" USING btree ("plan_id","plan_revision");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lifestyle_checkins" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_id" integer NOT NULL,
	"task_id" integer NOT NULL,
	"checkin_date" text NOT NULL,
	"status" text NOT NULL,
	"note" text,
	"evidence_status" text,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_checkin_task_date" ON "lifestyle_checkins" USING btree ("task_id","checkin_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_checkin_user_date" ON "lifestyle_checkins" USING btree ("user_id","checkin_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_checkin_plan_date" ON "lifestyle_checkins" USING btree ("plan_id","checkin_date");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lifestyle_attributions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"plan_id" integer,
	"factor" text NOT NULL,
	"period_start" text NOT NULL,
	"period_end" text NOT NULL,
	"execution" jsonb,
	"intermediate_metrics" jsonb,
	"result_metrics" jsonb,
	"sample_nights" integer,
	"execution_weeks" integer,
	"comparable" boolean,
	"confounders" jsonb,
	"conclusion" text,
	"conclusion_note" text,
	"next_action" text,
	"review" jsonb,
	"not_causal" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"attribution_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_attribution_key" ON "lifestyle_attributions" USING btree ("attribution_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_attribution_user_factor" ON "lifestyle_attributions" USING btree ("user_id","factor","period_start");
