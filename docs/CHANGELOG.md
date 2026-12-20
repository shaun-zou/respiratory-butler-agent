# CHANGELOG

## [未发布] — M2-1 BE-02 血氧联动落库（AR-09）

- 新增 `spo2_link_records`（迁移 `0005`）与唯一索引修复（迁移 `0006`）：去重键 `deviceSn|治疗夜|spo2_low`，多设备家庭按设备隔离，不再使用占位 `local`。
- 口径定稿：**同一治疗夜永久只触达一次**。RE-02 仍按 24h 历史窗口判 duplicate，超过 24h 规则层可能返回 linked，但落库层一律 duplicate、不再发 `mon_alert_delivered`；摘要卡片保持可见（`record.delivered=true`），不重复触达。
- 夜间（静默窗口）只落库 `delivered=false` 并发 `mon_alert_suppressed(silent)`，不新增推送；次日摘要置顶（`spo2Link.placement`，站内强标记）。
- 对话链路同样回填 `record.duplicate`，文本正常回答但不再重复触达。
- `0006` 兼容两条历史路径（旧 `0005` 普通索引 / 改写版 `0005` 唯一索引）：先清理重复 `dedupe_key`（优先保留 `delivered=true`，其次最早），再重建唯一索引。
- 注销（`DeleteResult.deleted`）纳入 `spo2_link_records`；晨间埋点身份按请求用户 / 库内 cohort / session（未传登记 `s-unspecified`），不再硬编码 PB-2。
- FE-02 血氧联动提示卡：晨间摘要按 `spo2Link.placement.slot=morning_top` 在首屏顶部出卡（AR-09 累计分钟 + SA-3 短版 + 转人工），仅站内、`push=false`；出口只保留「转人工」，不挂 `?q=就医`（该问句会命中 `medical_advice` 的 SA-6/120，与 AR-09 呼吸科层级冲突；对话侧 AR-09 需要 `linked`，摘要触达后同夜为 duplicate，无法稳定复现），呼吸科建议由正文承担；`duplicate` 且 `record.delivered=true` 时卡片保留但 FE 不发事件；`night_record_only` / `below_threshold` / `unsupported` / `parse_error` / `no_samples` / `null` 一律不出卡，缺失不显示成 0；不改 88/12 阈值、AR-09 夜间不穿透与 `guard/` 判定。

## [0.2.2] - 2026-12-17 — 夜间/对话固定出口文案修订

- 夜间与对话降级的固定出口「换个说法」统一改为「重新描述」，行为不变（聚焦输入框、回填上一问、不发送、不重复回答）。
- 同步夜间「重新描述」提示语（漏气、憋闷、口干、面罩不舒服、机器响/连不上五类）与相关测试、验证包、口径文档。
- 不改 guard 判定、阈值与 SA/AR 原话术；产品侧另行同步 PRD 与文案清单。

## [0.2.1] - 2026-12-15 — staging 验证环境与部署包

本版只做「可 staging 验证」的工程准备，**不改** guard 确定性语义、阈值取值与 SA/AR 话术，不接真实 LLM。

### 新增（部署与验证能力）
- 【阶段 1】Postgres 运行时：`DATABASE_URL` 切换到 node-postgres，PGlite 保留为本地默认；`DB_DRIVER` 可显式覆盖；两种驱动共用同一份 `drizzle/` 迁移与查询。
- 【阶段 1】启动迁移/种子可选：`DB_AUTO_MIGRATE`（默认开）、`DB_AUTO_SEED`（默认关，空库写 30 夜示例种子）；`npm run db:migrate` 支持 `--seed / --pglite / --url / --data-dir`。
- 【阶段 1】`GET /api/health`：只读健康检查（驱动、迁移可用性、段数、规则版本），数据库不可用返回 503。
- 【阶段 2】部署包：`Dockerfile`（Next standalone、非 root 运行）、`docker-compose.yml`（app + postgres:16）、`.env.example`、`scripts/start.sh` + `scripts/wait-for-db.mjs` + 容器内 `scripts/migrate.mjs`。
- 【阶段 3】遥测导入：`npm run import:telemetry -- <file>` 支持 JSON/CSV，逐行校验（DR-02 哨兵、时序、时长自洽、文件内重复键）、DQ 分档、同夜整夜替换幂等，输出新增/替换/跳过与错误行报告。
- 【阶段 3】30 夜真实格式样例：`samples/telemetry/30-nights.json|csv`（示例数据，待审核）。
- 【阶段 4】验证脚本：`npm run verify:pg`（真实 Postgres 迁移/种子/索引）、`npm run smoke -- --base <url>`（六流程 HTTP 冒烟）、`npm run staging:dry-run`（无 Docker 等价干跑）。

### 验证
- 真实 PostgreSQL 18.7（embedded-postgres）：迁移建表、重复迁移、种子、治疗夜口径、`seg_idem` 唯一索引 5/5。
- 六条关键流程（晨间报告 / 夜间应答 / 转人工 / 复诊材料 / 流失预警 / 配对+睡前准备）6/6 通过，编排步骤 5/5。
- 导入幂等：同文件二次导入与 JSON→CSV 跨格式导入均全部跳过（30 夜）。
- 门禁：test 1537 通过、acceptance P0 通过且 AC-16~AC-28 100%、e2e 6/6、typecheck 0 error、build 成功。

### 文档
- 新增 `docs/staging-runbook.md`（部署/迁移/种子/回滚/日志/无 Docker 替代路径）、`docs/telemetry-import.md`、`docs/validation-dry-run.md`（含问题与严重级别）。
- 新增验证包 `docs/validation/user-validation-kit.md`、`docs/validation/compliance-review-pack.md`。
- 新增 `docs/RELEASE-NOTES-v0.2.1.md`。

### 已知限制（不阻塞本版）
- 本环境无 Docker：镜像构建与 `docker compose up` 未实机执行，仅静态审查 + standalone 生产形态实跑；需在有 Docker 的机器复跑一次。
- 导入与报告链路绑定单设备 `SEED_DEVICE_SN`（MVP 单用户模型）；多设备需拆文件并待后续参数化。
- 厂商真实导出的字段命名（`alarm_codes` 分隔符、`position` 形态）待与数据/设备负责人确认。
- `usage_minutes` 允许 5%（不少于 5 分钟）超段时长容差，属工程折中，待数据负责人确认。
- AR-09 夜间是否穿透、SA-5 服务时段与等待口径等仍为「示例数据，待审核」；本版不接真实 LLM。

## [0.2.0] - 2026-12-15 — M1 首发口径统一

### 口径变更（Q1–Q9）
- 【Q1 / FR-RPT-07】三档标签 ACTION 统一为「建议处理」，「需行动」退出对外输出。
- 【Q2 / FR-MON-12、PG-13、WF-02】夜间极简出口固定「换个说法 / 转人工」；连续 3 次未命中断路保留「明早联系顾问 / 就医」。
- 【Q3 / FR-CHAT-03、PG-06】PG-06 六项与首页五项并轨；第 6 项为「智能交互」，转人工不计入能力入口。
- 【Q4 / FR-CHAT-10、AC-20】M1 不展示语音；AC-20 语音子项移至 M3。
- 【Q5 / SA-5、PG-18】区分服务/非服务时段 SA-5；对外等待口径统一「约 3 分钟」；3/24/9:00–21:00 保持示例待审核。
- 【Q6 / FR-RPT-09、PG-15、AC-31】复诊材料固定 A4/16mm/9pt、1–2 页目标；M1 仅脱敏，移除全名开关。
- 【Q7 / FR-CHAT-08、PG-19】免责浮层不强制勾选，保持「我知道了」单按钮。
- 【Q8 / AR-09、§7.4】AR-09 夜间不穿透，按 LA-3 静默；#65 待医学确认。
- 【Q9 / FR-PREP-10、PG-09】睡前清单对外 3 条（3 组 5 检查点）。

### 修复
- 夜间出口按钮不再把按钮字面当作用户提问发送。
- 非服务时段不再展示「正在为你转接 / 预计等待 3 分钟」。
- 移除复诊材料「显示全名」死控件。

### 文档
- PRD V1.3：附录 {grade}、PG-06、AC-20、SA-5、FR-RPT-09/PG-15、PG-19、§7.4、PG-09。
- 本裁决备忘录：docs/口径裁决-M1.md。

### 兼容性与影响
- 报告页脚 RULE_VERSION v1 → v2。
- 埋点 app_version 0.1.0 → 0.2.0（抽为 `src/lib/version.ts` 的 `APP_VERSION` 单一常量）。
- 导出/打印、报告与摘要展示词同步为「建议处理」。

### 验收
- npm test / typecheck / acceptance / e2e / build 全部通过。
- 9 项专项回归与页面冒烟通过。

### 已知限制（不阻塞 M1）
- AR-09 夜间不穿透、未接独立主动告警（#65 待医学确认）。
- 语音输入与播报未交付（FR-CHAT-10 P2，M3）。
- 复诊材料仅脱敏显示；长图导出未实现（PDF 由打印替代）。
- 坐席时段 9:00–21:00、等待 3 分钟、留言 24 小时仍为示例占位。
