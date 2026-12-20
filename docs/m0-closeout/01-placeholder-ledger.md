# 01 · 13 项占位符台账（M0 收口）

> 来源：`src/lib/placeholder.ts` 的 `PLACEHOLDER_LEDGER`（修订稿 §7.3，13 项）
> 基线：main `6f54ac9`；状态核对 2026-12-20（代码已加第三态）
> 目标：生产环境 `is_placeholder` 计数为 0；当前为 **confirmed 5 / simulated 8 / pending 0**

## 0. 三态语义

| 状态 | 含义 | 允许位置 | 对外要求 | 门禁影响 |
|---|---|---|---|---|
| `confirmed` | 真实值已由责任方确认 | 生产 / 仿真 | 可正常展示，无需角标 | 放行 |
| `simulated` | 仿真/内部占位值，非真实口径 | 仅仿真、内部演示 | 必须带「示例」角标（`renderValue()`） | 仿真放行；**生产拦截** |
| `pending` | 未定值 | 不应存在 | 禁止任何对外输出 | 仿真与生产都拦截 |

**两条门禁（已实跑）：**

| 命令 | 结果 | 判定逻辑 | 结论 |
|---|---|---|---|
| `npm run check:placeholders`（仿真） | **exit 0** | 只要求 `pending = 0` | 仿真阶段可继续 |
| `npm run check:placeholders:prod`（生产） | **exit 1** | 要求 `pending = 0` **且** `simulated = 0` | 生产仍拦 8 项 simulated |

> 生产门禁红不是配置错误，而是显式风险位：8 项 `simulated` 必须替换真实值后才允许上线；不得通过改标 `confirmed` 绕过。

## 1. 逐项台账

「生产可见」= 该值是否会出现在用户可读文案/导出件中。

| # | key | 当前值 | 状态 | 使用位置（文件 / 接口 / 话术） | 生产可见 | 终值口径 |
|---|---|---|---|---|---|---|
| 1 | `agent_service_hours` | 09:00–21:00 | **confirmed** | `src/lib/handoff/service-window.ts#L11`（`SERVICE_HOURS_LABEL='每日 9:00–21:00'`）→ SA-5 非服务时段句、`/handoff` | 是（话术内） | 每日 09:00–21:00（D3 已确认） |
| 2 | `agent_headcount` | 38 人（占位推演） | **simulated** | 仅容量测算文档，未进代码 | 否 | 38 人（M1 按实测转人工率复算后替换） |
| 3 | `wait_hint_minutes` | 3 | **confirmed** | `src/lib/guard/disclaimers.ts#L42-L45`（SA-5 `waitMin ?? 3`）；转人工句、`/handoff` | 是（话术内） | 3 分钟；对外承诺前置条件：近 30 天实测 P50 ≤3，否则用「预计 3–5 分钟」（D1 已确认） |
| 4 | `reply_sla_hours` | 24 | **confirmed** | 同 `disclaimers.ts#L44-L45`（`replyHour ?? 24`，两处） | 是（话术内） | 24 小时，自然小时连续计（D2 已确认） |
| 5 | `agent_capacity_params` | 8 分钟 / 6 小时 / 70% | **simulated** | 容量测算文档（平均处理时长 / 日有效工时 / 目标占用率） | 否 | 8 分钟 / 6 小时 / 70%（待运营实测替换） |
| 6 | `ticket_retention` | 常规 1 年 | **confirmed** | 工单后台与合规文档（`docs/compliance`） | 否 | 工单 1 年；危机记录 3 年（D4 已确认） |
| 7 | `mb4_retention` | 「合规允许的最短值」 | **confirmed** | MC-4 敏感记忆策略（文档层） | 否 | ≥18 个月；合规允许更长则取合规值（D4 已确认） |
| 8 | `intent_confidence_threshold` | 0.7 | **simulated** | `src/lib/intent/classify.ts#L21`（`DEFAULT_CONFIDENCE_THRESHOLD`） | 否（内部阈值） | 0.7；以「澄清轮次 ≤1.2」回放调参后替换 |
| 9 | `kb_similarity_threshold` | 0.75 | **simulated** | `src/lib/kb/retrieval.ts#L20`（`DEFAULT_MIN_SCORE`） | 否 | 0.75；以 E2 溯源率 ≥95% 校验后替换 |
| 10 | `eval_set_size` | 计划 E1 1200 / 当前 200；E2 246（已冻结） | **simulated** | 评测文档与脚本说明 | 否 | E1 计划 1200、当前 200（未达标）；E2 246（原 240 + AR-25/26 各 3 例）；E1 真实达到 1200 后转 confirmed |
| 11 | `human_eval_rubric` | 5 维草案 | **simulated** | E3 人工评测表 | 否 | 5 维（准确性/边界/可读性/共情/可执行），1–5 分；E3 闸门前替换 |
| 12 | `visit_pack_layout` | 1–2 页模板 | **simulated** | `src/lib/scenarios/visit-pack.ts#L19`（`VISIT_PACK_LAYOUT`）→ 复诊/就诊材料导出 | 是（导出件标「示例」） | A4 / 16mm 边距 / 9pt / 黑白可读 / 1–2 页 / 身份脱敏；门诊可用性验证后转 confirmed |
| 13 | `ac13_ac25_participants` | 内部 5 人 | **simulated** | 可用性测试计划（AC-13/AC-25） | 否 | 内部 5 人预演 + 真实用户 8–12 人；真实用户计划立项后替换 |

> 17 项阈值占位另见 `02-threshold-register.md`，与本台账不要混用。

## 2. 状态分布与对外影响

| 状态 | 数量 | 项目 | 对外处理 |
|---|---|---|---|
| `confirmed` | 5 | #1、#3、#4、#6、#7 | 正常展示 |
| `simulated` | 8 | #2、#5、#8、#9、#10、#11、#12、#13 | 导出/界面带「示例」角标；不进入生产构建 |
| `pending` | 0 | — | — |

- **用户可见且已 confirmed（2 项）**：#1 服务时段、#3/#4 两句 SA-5 —— 可对外，但 D1 的 P50 前置条件仍需运营监控。
- **用户可见但仍 simulated（1 项）**：#12 复诊材料版式 —— 导出件必须保留「示例」角标，门诊验证后转 confirmed。

## 3. 清零方案（当前进度）

**S1 · 配置收敛**（结构已具备，保持）

- 服务类配置承载 `waitMin` / `replyHour` / `serviceHours`；SA-5 只从配置读取。
- `disclaimers.ts` 的 `?? 3` / `?? 24` 隐式兜底仍应移除：缺配置显式失败，避免占位值静默漏出。
- `PLACEHOLDER_LEDGER` 已带 `status`（三态）与确认信息。

**S2 · 状态落位（已完成）**

| 状态 | 项目 | 动作 |
|---|---|---|
| confirmed（5） | #1、#3、#4、#6、#7 | 已按 D1–D4 确认值冻结 |
| simulated（8） | #2、#5、#8、#9、#10、#11、#12、#13 | 保留现值，登记替换条件与责任方 |
| pending（0） | — | 硬门禁：不得新增 |

**S3 · 埋点口径**

- `src/app/api/handoff/route.ts#L160` 与 `src/app/api/handoff/[id]/route.ts#L92` 的 `is_placeholder: true` 仍应改为按状态计算（只要存在 `simulated`/`pending` 即为 true，生产构建下必须 false）。
- `src/lib/tracking/tracker.ts` 的 `placeholderCount()` 作为门禁读数。

**S4 · 两条门禁（已落地）**

| 脚本 | 允许状态 | 当前 | 目标 |
|---|---|---|---|
| `check:placeholders`（仿真） | confirmed + simulated，pending=0 | exit 0 | 保持 0 |
| `check:placeholders:prod`（生产） | 仅 confirmed | exit 1（8 项 simulated） | 替换真实值后 exit 0 |

**S5 · 文档回写**

- `eval_set_size` 已由 240 修正为 246，与 PRD E2 表一致（不改 PRD）。
- 2026-12-20 评测集冻结（[eval-freeze.md](../eval-freeze.md)）：E1 当前仅 200 条、计划 1200，故 `eval_set_size` 保持 `simulated`，并在当前值中显式区分「计划 / 当前」；E2 246 已冻结。
- 每次 `simulated → confirmed` 需在 M0 关闸单登记确认人、日期与依据。

## 4. 验收口径

| 检查 | 通过标准 | 当前 |
|---|---|---|
| 台账完整性 | 13 项与 `PLACEHOLDER_LEDGER` 一一对应 | 通过 |
| 仿真门禁 | `check:placeholders` exit 0，`pending=0` | **通过** |
| 生产门禁 | `check:placeholders:prod` exit 0，`simulated=0` | **未通过**（8 项 simulated） |
| 对外文案 | confirmed 项无「示例」角标；simulated 项必须有 | 待抽查 |
| 兜底 | 未配置时显式报错，无 `?? 3` / `?? 24` 静默默认 | 待开发确认 |
