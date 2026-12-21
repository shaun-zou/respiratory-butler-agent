-- DATA-03 增补：体重序列（FR-LIFE-09「BMI/体重趋势连续 4 周上升」）
-- 范围：一行一个「用户 × 测量日 × 来源」，同日同来源唯一；不存热量、代餐、药物与减重处方。
-- 缺失口径：weight_kg 缺失写 null，不写 0；有值时必须 > 0（CHECK 兜底）。
-- 只做加法：不改 0000–0011 任何历史迁移；回滚见 drizzle/rollback/0012_lifestyle_weight.down.sql。
CREATE TABLE IF NOT EXISTS "lifestyle_weight_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"measured_date" text NOT NULL,
	"weight_kg" double precision,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lifestyle_weight_kg_check" CHECK ("weight_kg" IS NULL OR "weight_kg" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lifestyle_weight_user_date_source" ON "lifestyle_weight_records" USING btree ("user_id","measured_date","source");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lifestyle_weight_user_date" ON "lifestyle_weight_records" USING btree ("user_id","measured_date");
