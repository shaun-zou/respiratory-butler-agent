-- DATA-02：血氧原始分钟样本（用于推导整夜低于阈值累计分钟）
ALTER TABLE "telemetry_segments" ADD COLUMN "spo2_samples" jsonb;
