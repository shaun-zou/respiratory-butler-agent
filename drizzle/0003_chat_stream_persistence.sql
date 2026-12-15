-- 流式与埋点落库：请求幂等键与埋点去重键（D-08/D-09/AC-19）
ALTER TABLE "messages" ADD COLUMN "client_request_id" text;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_client_request_idem" ON "messages" USING btree ("client_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tracking_events_dedupe" ON "tracking_events" USING btree ("dedupe_key");
