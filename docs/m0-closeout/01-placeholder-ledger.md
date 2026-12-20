# 01 · 13 项占位符台账（M0 收口）

> 来源：`src/lib/placeholder.ts` 的 `PLACEHOLDER_LEDGER`（修订稿 §7.3，13 项）
> 目标：生产环境 `is_placeholder` 计数为 0（上线门禁）
> 基线：main `6f54ac9`；核对日期 2026-12-20

## 1. 逐项台账

「生产可见」= 该值是否会出现在用户可读文案/导出件中；可见项必须由负责人确认，不可见项按推荐值冻结即可。

| # | key | 当前值 | 使用位置（文件 / 接口 / 话术） | 生产可见 | 建议终值 | 依据 | 替换条件 | 责任方 |
|---|---|---|---|---|---|---|---|---|
| 1 | `agent_service_hours` | 09:00–21:00 | `src/lib/handoff/service-window.ts#L11`（`SERVICE_HOURS_LABEL='每日 9:00–21:00'`）→ SA-5 非服务时段句、`/handoff` 页 | **是**（话术内） | **每日 09:00–21:00**（保持不变） | Q-HO-01；MB-4/MB-5 测算 | 运营确认排班 | 服务运营 |
| 2 | `agent_headcount` | 38 人（占位推演） | 仅容量测算文档，未进代码 | 否 | **38 人**（M0 保守值，M1 按实测转人工率复算） | Q-HO-01；Q-HO-10 | 运营确认 | 服务运营 |
| 3 | `wait_hint_minutes` | 3 | `src/lib/guard/disclaimers.ts#L42-L45`（SA-5 完整版 `waitMin ?? 3`）；转人工句、`/handoff` | **是**（话术内） | **3 分钟**，前置条件：近 30 天实测 P50 ≤3；否则改「预计 3–5 分钟」 | Q-HO-02；PRD 指标「等待提示 ≤3 分钟（待运营确认）」 | 运营 + 合规确认可承诺 | 服务运营 + 合规 |
| 4 | `reply_sla_hours` | 24 | 同 `disclaimers.ts#L44-L45`（`replyHour ?? 24`，两处：非服务时段句、服务时段句） | **是**（话术内） | **24 小时**，按自然小时连续计（不扣非服务时段） | Q-HO-03；SA-5 | 运营确认 | 服务运营 |
| 5 | `agent_capacity_params` | 8 分钟 / 6 小时 / 70% | 容量测算文档（平均处理时长 / 日有效工时 / 目标占用率） | 否 | **8 分钟 / 6 小时 / 70%** | Q-HO-10；PRD 坐席规模测算表 | 运营确认 | 服务运营 |
| 6 | `ticket_retention` | 常规 1 年 | 工单后台与合规文档（`docs/compliance`） | 否 | **工单 1 年；危机记录 3 年** | Q-HO-09 | 合规确认 | 合规 |
| 7 | `mb4_retention` | 「合规允许的最短值」 | MC-4 敏感记忆策略（文档层） | 否 | **18 个月起**（合规允许更长则取合规值） | Q-INT-03；MC-4 | 合规确认 | 合规 |
| 8 | `intent_confidence_threshold` | 0.7 | `src/lib/intent/classify.ts#L21`（`DEFAULT_CONFIDENCE_THRESHOLD`） | 否（内部阈值） | **0.7**（以「澄清轮次 ≤1.2」调参后冻结） | Q-INT-02 | 算法回放验证 | 算法 |
| 9 | `kb_similarity_threshold` | 0.75 | `src/lib/kb/retrieval.ts#L20`（`DEFAULT_MIN_SCORE`） | 否 | **0.75**（E2 溯源率 ≥95% 前置） | Q-KB-05 | 算法验证 | 算法 |
| 10 | `eval_set_size` | E1 1200 / E2 240 | 评测文档与脚本说明 | 否 | **E1 1200 / E2 246**（原 240 + AR-25/26 各 3 例） | 开发计划 §7.2；PRD E2 表 | 直接执行（已定） | 算法 + 质量 |
| 11 | `human_eval_rubric` | 5 维草案 | E3 人工评测表 | 否 | **5 维（准确性 / 边界 / 可读性 / 共情 / 可执行），1–5 分** | 开发计划 §7.2 | E3 闸门前冻结 | 质量 |
| 12 | `visit_pack_layout` | 1–2 页模板 | `src/lib/scenarios/visit-pack.ts#L19`（`VISIT_PACK_LAYOUT`）→ 复诊/就诊材料导出 | **是**（导出件标「示例」） | **A4 / 16mm 边距 / 正文 9pt / 黑白可读 / 1–2 页 / 身份默认脱敏** | PRD FR-RPT-09、AC-31；SIM-DOC-01 | 门诊可用性验证（R-07） | 产品 + 医学顾问 |
| 13 | `ac13_ac25_participants` | 内部 5 人 | 可用性测试计划（AC-13/AC-25） | 否 | **内部 5 人预演 + 真实用户 8–12 人** | #53 | 真实用户计划立项 | 产品 + 质量 |

> 注：13 项之外，代码还有 17 项阈值占位（`THRESHOLD_PROVENANCE='placeholder'`），另见 `02-threshold-register.md`；这两套不要混用。

## 2. 生产可见性小结

- **用户可见（4 项）**：`agent_service_hours`、`wait_hint_minutes`、`reply_sla_hours`、`visit_pack_layout` —— 这 4 项必须先确认再冻结，且界面/导出件在冻结前必须带「示例」角标（`renderValue()` 已支持）。
- **内部不可见（9 项）**：按 §1 推荐值冻结即可，不需要逐项拍板。

## 3. 清零方案（配置化 + 门禁）

**S1 · 配置收敛（去掉 `??` 兜底）**

- 新增服务配置模块承载 `waitMin` / `replyHour` / `serviceHours`，SA-5 只从配置读取。
- 删除 `disclaimers.ts` 中的 `?? 3` / `?? 24` 隐式兜底：缺配置应显式失败，避免占位值静默漏到生产。
- `PLACEHOLDER_LEDGER` 每项增加 `status: 'frozen' | 'pending'` 与 `frozenAt`、`confirmedBy` 字段。

**S2 · 分批冻结**

| 批次 | 项目 | 前置 |
|---|---|---|
| 第一批（可直接执行） | #2、#5、#8、#9、#10、#11、#12、#13 | 无（本文件即依据） |
| 第二批（待确认） | #1、#3、#4、#6、#7 | D1/D2/D3/D5 拍板（#6/#7 归 D5） |

**S3 · 埋点口径**

- `src/app/api/handoff/route.ts#L160` 与 `src/app/api/handoff/[id]/route.ts#L92` 目前硬编码 `is_placeholder: true`。
- 改为按 `PLACEHOLDER_LEDGER.pending.length > 0`（或注册表 `placeholders().length > 0`）计算；生产构建下必须为 `false`。
- 保持 `src/lib/tracking/tracker.ts` 的 `placeholderCount()` 作为门禁读数。

**S4 · CI 门禁**

- 新增脚本 `scripts/check-placeholders`：`NODE_ENV=production` 构建时若 `pending > 0` 直接失败。
- `tests/placeholder.test.ts` 增断言：13 项 key 齐全、冻结后 `pending === 0`、`renderValue()` 不再返回「示例」角标。

**S5 · 文档回写**

- `eval_set_size` 的 240 已过时，随本包改为 246（PRD E2 表已是 246，无需改 PRD）。
- M0 关闸记录中登记 13 项冻结日期与确认人。

## 4. 门禁口径（验收）

| 检查 | 通过标准 |
|---|---|
| 台账完整性 | 13 项 key 与 `PLACEHOLDER_LEDGER` 一一对应，无新增未登记项 |
| 生产占位 | 生产构建 `is_placeholder` 计数 = 0；埋点与页面角标均无「示例」 |
| 文案兜底 | 未配置时显式报错，不出现 `?? 3` / `?? 24` 这类静默默认 |
| 用户可见项 | 4 项均有确认人 + 确认日期 + 依据链接 |
