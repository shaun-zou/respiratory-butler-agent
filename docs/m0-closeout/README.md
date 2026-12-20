# M0 收口包（2026-12-20）

> 基线：main `6f54ac9`（feat/m1-pb3 已合入）+ PRD V1.3.4
> 范围：13 项占位符台账、17 项阈值出处、AR-09 夜间穿透结论、最小拍板清单
> 性质：仅文档；不含代码改动。文中「模拟签字」为仿真开发口径下的审核留痕，不替代真实医学顾问/注册合规签字。

## 0. 结论摘要

| 事项 | 结论 | 是否阻塞 M0 关闸 |
|---|---|---|
| 13 项占位符 | 8 项可按推荐值直接冻结；5 项（SA-5 两句、服务时段、工单/MC-4 留存期）需负责人确认 | 是（生产 `is_placeholder=0`） |
| 17 项阈值 | 数值全部维持现值，**只做 provenance 冻结**；其中 spo2 88/12、leak 24 等 4 项需医学确认 | 是（冻结即门禁） |
| AR-09 夜间穿透 | 推荐**不穿透**（保持 LA-3 静默、次日优先触达），与现行代码一致 | 是（#65 需医学确认，但不改代码） |
| `is_placeholder` 埋点 | 两处硬编码 `true` 必须改为按配置状态计算 | 是 |

## 1. 文件清单

| 文件 | 内容 | 对应 PRD/计划 |
|---|---|---|
| [01-placeholder-ledger.md](./01-placeholder-ledger.md) | 13 项占位符逐项台账、生产可见性、清零方案与门禁 | 开发计划 §7.1 第 2 项；`src/lib/placeholder.ts` |
| [02-threshold-register.md](./02-threshold-register.md) | 17 项阈值取值、出处、签字状态、`RULE_VERSION` 留痕建议 | 开发计划 §7.1；`src/lib/rules/thresholds.ts` |
| [03-ar-09-night-penetration.md](./03-ar-09-night-penetration.md) | AR-09 穿透/不穿透结论、影响面、测试与模拟审核留痕 | 开发计划 §7.1 第 3 项（#65）；修订稿 §7.4 |
| 本文件 | 索引 + 最小拍板清单 + 执行划分 | — |

审核流水登记见 [`docs/compliance/simulated-review/register.md`](../compliance/simulated-review/register.md)：`SIM-M0-01`（本包）、`SIM-COPY-03`（AR-09）。

## 2. 最小拍板清单（5 项，均已给推荐值）

| # | 决策 | 推荐值 | 影响 | 不确认的后果 |
|---|---|---|---|---|
| D1 | SA-5 等待提示 `wait_min` 是否可对外承诺 | **3 分钟**，且仅在近 30 天实测 P50 ≤3 时使用；否则改为「预计 3–5 分钟」 | SA-5 全文与短版、转人工页、Q-HO-02 | 承诺值失准 → 客诉与合规风险 |
| D2 | SA-5 留言回复时限 `reply_hour` | **24 小时（自然小时，跨非服务时段连续计）** | SA-5 非服务时段句、留言回电 | 回复 SLA 无依据 |
| D3 | 人工服务时段 | **每日 09:00–21:00**（沿用现值） | `SERVICE_HOURS_LABEL`、SA-5、转人工分流 | 时段外误报「正在转接」 |
| D4 | AR-09 夜间是否穿透 + 血氧/漏气阈值 | **不穿透**；`spo2LowThreshold=88`、`spo2LowMinutes=12`、`leakP95Watch=24` 维持现值 | 夜间清单、AR-09 话术、SIM-THR-07/08/09 | 夜间唤错误报或漏报 |
| D5 | 留存期：工单 / MC-4 敏感记忆 | 工单 **1 年**、危机记录 **3 年**；MC-4 取合规允许最短但 **≥18 个月** | 合规、记忆删除策略 | 合规审计不通过 |

> 其余 8 项占位符与 14 项阈值**不需要逐项拍板**，按推荐值冻结即可（见 §3）。

## 3. 可直接执行 vs 必须确认

**可直接执行（按推荐值落地，不需再问）：**

1. 内部/版式类占位符 8 项冻结：`agent_headcount=38`、`agent_capacity_params=8 分钟/6 小时/70%`、`intent_confidence_threshold=0.7`、`kb_similarity_threshold=0.75`、`eval_set_size=E1 1200/E2 246`、`human_eval_rubric=5 维`、`visit_pack_layout=1–2 页`（版式参数先冻结，对外前仍需门诊可用性验证）、`ac13_ac25_participants=内部 5 人（另加真实 8–12 人）`。
2. `PLACEHOLDER_LEDGER` 增加 `status` 字段与生产门禁脚本；`is_placeholder` 改为按状态计算（两处硬编码 `true` 移除）。
3. 17 项阈值 provenance 冻结（数值不变），`RULE_VERSION` 升到 v3 并写入 `audit_logs`。
4. AR-09 的文档、注释与测试同步为「不穿透」定稿口径（不改判定逻辑）。
5. 评测集说明与台账 `eval_set_size` 由 240 改 246（已与 PRD E2 一致）。

**必须用户确认（4 组，对应 D1–D5 中带外部责任的项）：**

- D1 等待提示可承诺值（服务运营 + 合规）
- D2 回复时限口径（服务运营）
- D3 服务时段（服务运营）
- D4 AR-09 不穿透 + 3 个医学阈值（医学）
- D5 留存期（合规，覆盖 #6/#7）

> D4 的推荐值「不穿透」= 现状，因此**即使未确认也不影响 M0 关闸**；一旦医学改判为穿透，需按 `03-ar-09-night-penetration.md` §5 的影响面清单升版并补测试。

## 4. 关门判定

M0 关闸需同时满足：

1. 13 项占位符 `status=frozen` 且生产构建 `pending=0`（D1–D3、D5 确认后）。
2. 17 项阈值 provenance 全部有签字来源，`RULE_VERSION` 冻结为 v3。
3. AR-09 结论入 PRD/登记表，`NOT_PENETRABLE` 注释与测试一致。
4. `npm test` / `npm run acceptance` / `npm run typecheck` 全绿，且新增占位符门禁脚本进 CI。
