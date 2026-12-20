# M0 收口包（2026-12-20）

> 基线：main `6f54ac9`（feat/m1-pb3 已合入）+ PRD V1.3.4
> 范围：13 项占位符台账、17 项阈值出处、AR-09 夜间穿透结论、最小拍板清单
> 性质：仅文档；不含代码改动、不改 PRD 通过标准。文中「模拟签字」为仿真开发口径下的审核留痕，不替代真实医学顾问/注册合规签字。

## 0. 结论摘要

| 事项 | 结论 | 状态 |
|---|---|---|
| 13 项占位符 | **confirmed 5 / simulated 8 / pending 0**；仿真门禁过、生产门禁红 | 仿真可继续；上线前须替换 8 项 simulated |
| 两条门禁 | `npm run check:placeholders` **exit 0**；`npm run check:placeholders:prod` **exit 1**（拦 8 项 simulated） | 结论成立、无需回退 |
| 17 项阈值 | 数值全部维持现值，只做 provenance 冻结（`v2` → `v3`） | 待医学/运营签字 |
| AR-09 夜间穿透 | **不穿透**（维持 LA-3 静默、次日优先触达），与现行代码一致 | 已定稿，不改代码 |

### 0.1 三态语义

| 状态 | 含义 | 允许出现的位置 | 是否阻塞 |
|---|---|---|---|
| `confirmed` | 真实值已由责任方确认，可直接对外 | 生产、仿真、对外话术/导出件 | 不阻塞 |
| `simulated` | 仿真/内部占位值，功能可跑但**不是真实口径** | 仅仿真环境、内部演示；对外件必须带「示例」角标 | **阻塞生产**，不阻塞仿真 |
| `pending` | 尚未定值，禁止用于任何对外输出 | 不应存在 | 阻塞一切；当前为 0 |

**两条门禁的结果与含义：**

- `npm run check:placeholders`（仿真门禁）→ **exit 0**：允许 `simulated` 存在，仅要求 `pending = 0`。
- `npm run check:placeholders:prod`（生产门禁）→ **exit 1**：生产口径不允许 `simulated`，8 项未替换真实值即红。
- 结论：**M0 可以按仿真口径继续推进，但生产门禁仍拦 `simulated` 8 项**；这 8 项不是漏配，而是待真实值/责任方确认的显式风险位。

### 0.2 13 项状态分布

| 状态 | 数量 | 条目 |
|---|---|---|
| `confirmed` | 5 | `agent_service_hours`、`wait_hint_minutes`、`reply_sla_hours`、`ticket_retention`、`mb4_retention` |
| `simulated` | 8 | `agent_headcount`、`agent_capacity_params`、`intent_confidence_threshold`、`kb_similarity_threshold`、`eval_set_size`、`human_eval_rubric`、`visit_pack_layout`、`ac13_ac25_participants` |
| `pending` | 0 | — |

> `confirmed` 5 项即原「待负责人确认」的 D1/D2/D3/D5 范围，按推荐值确认；`simulated` 8 项为内部/测算/版式类，不对外展示，可在仿真阶段保留。

## 1. 文件清单

| 文件 | 内容 | 对应 PRD/计划 |
|---|---|---|
| [01-placeholder-ledger.md](./01-placeholder-ledger.md) | 13 项逐项台账（含三态）、生产可见性、清零方案与两条门禁 | 开发计划 §7.1 第 2 项；`src/lib/placeholder.ts` |
| [02-threshold-register.md](./02-threshold-register.md) | 17 项阈值取值、出处、签字状态、`RULE_VERSION` 留痕建议 | 开发计划 §7.1；`src/lib/rules/thresholds.ts` |
| [03-ar-09-night-penetration.md](./03-ar-09-night-penetration.md) | AR-09 穿透/不穿透结论、影响面、测试与模拟审核留痕 | 开发计划 §7.1 第 3 项（#65）；修订稿 §7.4 |
| 本文件 | 索引 + 三态与门禁 + 执行划分 | — |

审核流水登记见 [`docs/compliance/simulated-review/register.md`](../compliance/simulated-review/register.md)：`SIM-M0-01`（本包）、`SIM-COPY-03`（AR-09）。

## 2. 已确认的最小决策（5 项，状态 confirmed）

| # | 决策 | 确认值 | 影响 |
|---|---|---|---|
| D1 | SA-5 等待提示 `wait_hint_minutes` | **3 分钟**，仅当近 30 天实测 P50 ≤3 时对外承诺；否则改用「预计 3–5 分钟」 | SA-5 全文与短版、转人工页 |
| D2 | SA-5 留言回复时限 `reply_sla_hours` | **24 小时**（自然小时连续计，不扣非服务时段） | SA-5 非服务时段句、留言回电 |
| D3 | 人工服务时段 `agent_service_hours` | **每日 09:00–21:00** | `SERVICE_HOURS_LABEL`、SA-5、转人工分流 |
| D4 | 留存期 `ticket_retention` / `mb4_retention` | 工单 **1 年**、危机记录 **3 年**、MC-4 **≥18 个月** | 合规、记忆删除策略 |
| D5 | AR-09 夜间穿透 | **不穿透**（已定稿）；`spo2LowThreshold=88`、`spo2LowMinutes=12`、`leakP95Watch=24` 维持现值，但真实医学签字仍待（SIM-THR-07/08/09 保持条件项） | 夜间清单、AR-09 话术 |

> 上表 D1–D4 对应的 5 项占位符为 `confirmed`，不再需要重新拍板；D5（AR-09）为医学结论「不穿透」，不改代码。真实运营/合规/医学的正式签字仍作为上线前动作（见各文件「真实产品替换项」）。

## 3. 执行划分

**可直接继续（`confirmed` 5 项 + `simulated` 8 项都无需外部输入）：**

1. 仿真环境与内部演示按现值运行；对外件对 `simulated` 项带「示例」角标。
2. `simulated` 8 项保持现值：`agent_headcount=38`、`agent_capacity_params=8 分钟/6 小时/70%`、`intent_confidence_threshold=0.7`、`kb_similarity_threshold=0.75`、`eval_set_size=计划 E1 1200/当前 200、E2 246`、`human_eval_rubric=5 维`、`visit_pack_layout=1–2 页`、`ac13_ac25_participants=内部 5 人`。
3. 阈值 provenance 冻结（数值不变），`RULE_VERSION` 升 v3 并落 `audit_logs.rule_version`。
4. AR-09 文档、注释与测试同步为「不穿透」定稿口径（不改判定逻辑）。

**上线前必须完成（生产门禁转绿的条件）：**

1. `simulated` 8 项替换为真实值，或由责任方确认后转 `confirmed`。
2. `npm run check:placeholders:prod` 退出码为 0；`pending` 与 `simulated` 均为 0。
3. 两处 `is_placeholder: true` 硬编码改为按状态计算（`api/handoff/route.ts#L160`、`api/handoff/[id]/route.ts#L92`）。

## 4. 关门判定

| 口径 | 条件 | 当前 |
|---|---|---|
| 仿真关闸（M0 开发可继续） | `pending = 0`，`check:placeholders` exit 0 | **已满足** |
| 生产上线门禁 | `pending = 0` **且** `simulated = 0`，`check:placeholders:prod` exit 0 | **未满足**（拦 8 项 simulated） |

M0 结论：**仿真口径已收口，生产口径仍开放**。生产门禁保持红色是预期行为，不得通过放宽门禁或把 `simulated` 改标 `confirmed` 来「变绿」——只能替换真实值。
