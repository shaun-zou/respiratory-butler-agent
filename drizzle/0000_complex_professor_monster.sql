CREATE TABLE "alert_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"channel" text NOT NULL,
	"delivered_at" timestamp with time zone,
	"suppressed_reason" text,
	"user_feedback" text
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"message_id" integer NOT NULL,
	"tier" text NOT NULL,
	"hit_rule_ids" jsonb NOT NULL,
	"disclaimer_ids" jsonb NOT NULL,
	"kb_ids" jsonb NOT NULL,
	"prompt_version" text NOT NULL,
	"rule_version" text NOT NULL,
	"data_as_of" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "baselines" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"metric" text NOT NULL,
	"p50" double precision NOT NULL,
	"p90" double precision NOT NULL,
	"window_nights" integer NOT NULL,
	"source" text NOT NULL,
	"frozen" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_sn" text NOT NULL,
	"model" text NOT NULL,
	"firmware" text NOT NULL,
	"capabilities" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"night_date" text NOT NULL,
	"type" text NOT NULL,
	"start_ts" timestamp with time zone NOT NULL,
	"end_ts" timestamp with time zone NOT NULL,
	"data_completeness" double precision NOT NULL,
	"status" text NOT NULL,
	"alert_level" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoffs" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"trigger" text NOT NULL,
	"priority" text NOT NULL,
	"context_summary" jsonb NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "kb_entries" (
	"kb_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"plain" text NOT NULL,
	"source_level" text NOT NULL,
	"source" text NOT NULL,
	"applicable" jsonb NOT NULL,
	"contraindicated" jsonb NOT NULL,
	"reviewer_medical" text,
	"reviewer_compliance" text,
	"version" text NOT NULL,
	"effective_date" text NOT NULL,
	"review_due_date" text NOT NULL,
	"status" text NOT NULL,
	"models" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"intent_l1" text,
	"confidence" double precision,
	"tier" text,
	"hit_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"disclaimers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_token_ms" integer,
	"valid_turn_index" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "nights" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_sn" text NOT NULL,
	"night_date" text NOT NULL,
	"usage_minutes" integer NOT NULL,
	"ahi" double precision,
	"leak_p95" double precision,
	"interruptions" integer DEFAULT 0 NOT NULL,
	"adherence_ok" boolean NOT NULL,
	"quality" text NOT NULL,
	"sample_hours" double precision NOT NULL,
	"is_nap" boolean DEFAULT false NOT NULL,
	"is_backfilled" boolean DEFAULT false NOT NULL,
	"computed_rule_version" text NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile" (
	"user_id" text PRIMARY KEY NOT NULL,
	"sleep_window" jsonb,
	"goal" text,
	"reminder_rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"style" text,
	"chronic_tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"emotional_flag" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "telemetry_segments" (
	"id" serial PRIMARY KEY NOT NULL,
	"device_sn" text NOT NULL,
	"model" text NOT NULL,
	"firmware" text NOT NULL,
	"night_date" text NOT NULL,
	"segment_no" integer NOT NULL,
	"start_ts" timestamp with time zone NOT NULL,
	"end_ts" timestamp with time zone NOT NULL,
	"usage_minutes" jsonb,
	"event_index" jsonb,
	"leak_median" jsonb,
	"leak_p95" jsonb,
	"pressure_avg" jsonb,
	"pressure_p95" jsonb,
	"mode" text NOT NULL,
	"alarm_codes" jsonb NOT NULL,
	"spo2_avg" jsonb,
	"spo2_min" jsonb,
	"hr_avg" jsonb,
	"position" jsonb,
	"data_completeness" double precision NOT NULL,
	"clock_drift_seconds" integer NOT NULL,
	"source_channel" text NOT NULL,
	"ingested_at" timestamp with time zone NOT NULL,
	"is_nap" boolean DEFAULT false NOT NULL,
	"quality" text NOT NULL,
	"quality_reasons" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracking_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_name" text NOT NULL,
	"common" jsonb NOT NULL,
	"props" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"cohort" text NOT NULL,
	"timezone" text DEFAULT 'Asia/Shanghai' NOT NULL,
	"age_group" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "baseline_user_metric" ON "baselines" USING btree ("user_id","metric");--> statement-breakpoint
CREATE UNIQUE INDEX "night_user_date" ON "nights" USING btree ("user_id","night_date");--> statement-breakpoint
CREATE UNIQUE INDEX "seg_idem" ON "telemetry_segments" USING btree ("device_sn","night_date","segment_no","is_nap");