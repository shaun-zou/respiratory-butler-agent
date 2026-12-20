-- BE-02：血氧联动落库（跨请求去重 + 次日置顶留痕；AR-09 夜间不穿透）
CREATE TABLE "spo2_link_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device_sn" text NOT NULL,
	"night_date" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"rule_id" text NOT NULL,
	"alert_level" text NOT NULL,
	"surface" text NOT NULL,
	"status" text NOT NULL,
	"delivered" boolean NOT NULL,
	"minutes" integer NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "spo2_link_key_decided" ON "spo2_link_records" USING btree ("dedupe_key","decided_at");--> statement-breakpoint
CREATE INDEX "spo2_link_device_night" ON "spo2_link_records" USING btree ("device_sn","night_date");
