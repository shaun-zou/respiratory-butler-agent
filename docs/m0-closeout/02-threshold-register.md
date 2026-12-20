# 02 · 17 项阈值出处与签字台账（M0 收口）

> 来源：`src/lib/rules/thresholds.ts`（`DEFAULT_THRESHOLDS` / `THRESHOLD_PROVENANCE`）
> 登记联动：`docs/compliance/simulated-review/register.md` 的 `SIM-THR-01~17`
> 原则：**M0 只冻结来源，不轻易改数值**；改任何一个值都必须经 `ThresholdRegistry.update()` 自动升 `RULE_VERSION` 并落 `audit_logs.rule_version`。

## 1. 17 项阈值

「模拟签字」为 2026-12-20 仿真评审（M-01 医学 / C-01 合规）结论，不替代真实签字。

| ID | 阈值 key | 当前值 | PRD 出处 | 来源状态 | 模拟签字 | 建议终值 | 生产可见 | 真实签字方 |
|---|---|---|---|---|---|---|---|---|
| SIM-THR-01 | `adherenceMinMinutes` | 240 | FD-31「每晚 ≥4 小时计达标」；CMS 依从性口径 | PRD 口径，未签字 | 通过（数值沿用） | 240 | 是（达标率/达标晚数） | 医学顾问 |
| SIM-THR-02 | `adherenceMinRatio` | 0.7 | FD-35「达标晚数 ÷ 有数据晚数」 | PRD 口径，未签字 | 通过（数值沿用） | 0.7 | 是 | 医学顾问 |
| SIM-THR-03 | `shortNightCount7d` | 3 | FR-MON-07 / AR-07 短夜提醒 | PRD 口径，未签字 | 通过（数值沿用） | 3 | 是（提示文案） | 医学顾问 |
| SIM-THR-04 | `highAhiConsecutiveNights` | 3 | FR-MON-02 / AR-08 持续高 AHI | PRD 口径，未签字 | 通过（数值沿用） | 3 | 是 | 医学顾问 |
| SIM-THR-05 | `highAhiAbsolute` | 10 | PRD「不设临床分度」，仅作高于治疗目标的提示线 | PRD 口径，未签字 | 通过（保留「不写分度」约束） | 10 | 是（不写「轻度/中度」） | 医学顾问 |
| SIM-THR-06 | `highAhiRelativeRise` | 0.5 | FR-MON-13 个体基线 | PRD 口径，未签字 | 通过（数值沿用） | 0.5 | 是 | 医学顾问 |
| SIM-THR-07 | `spo2LowThreshold` | 88 | AR-09；修订稿 #65 待医学确认 | **待确认** | 通过（有条件）：维持 88，仅用于「建议尽快到呼吸科」提示，不写分度、不诊断 | 88 | 是（AR-09 话术） | 医学顾问（#65） |
| SIM-THR-08 | `spo2LowMinutes` | 12 | 同上；AR-09 变量 `{{spo2_minutes}}` | **待确认** | 同上，维持 12 | 12 | 是 | 医学顾问（#65） |
| SIM-THR-09 | `leakP95Watch` | 24 | FR-MON-03；厂商漏气口径 | **待确认**（厂商口径） | 通过（有条件）：维持 24，话术只说「漏气偏高」不给阈值数字 | 24 | 是（不给数值） | 医学顾问 + 设备侧 |
| SIM-THR-10 | `leakConsecutiveNights` | 2 | FR-MON-03 / AR-07 | PRD 口径，未签字 | 通过 | 2 | 是 | 医学顾问 |
| SIM-THR-11 | `queueFallbackMinutes` | 10 | SA-5 / FR-CHAT-07（>10 分钟改兜底句） | 服务运营占位 | 通过（服务口径） | 10 | 是（兜底句触发） | 服务运营 |
| SIM-THR-12 | `firstResponseUrgentMinutes` | 5 | 转人工 SLA（紧急/高优首次响应） | 服务运营占位 | 通过（服务口径） | 5 | 否（后台 SLA） | 服务运营 |
| SIM-THR-13 | `firstResponseNormalMinutes` | 10 | 同上（常规） | 服务运营占位 | 通过 | 10 | 否 | 服务运营 |
| SIM-THR-14 | `queueEscalateMinutes` | 30 | 转人工超时升级 | 服务运营占位 | 通过 | 30 | 否 | 服务运营 |
| SIM-THR-15 | `agentSilentMinutes` | 15 | 人机接力回退 | 服务运营占位 | 通过 | 15 | 否 | 服务运营 |
| SIM-THR-16 | `urgentNoPickupSeconds` | 30 | LA-4 / 紧急工单未接起告警 | 服务运营占位 | 通过 | 30 | 否 | 服务运营 |
| SIM-THR-17 | `ticketMergeDays` | 7 | FR-CHAT-07 重复转人工合并 | 服务运营占位 | 通过 | 7 | 否 | 服务运营 |

> 说明：`SIM-THR-11~17` 属服务运营口径（非临床），医学评审人登记为「—」，不代表跳过评审；真正需要医学签字的是 01–10，其中 07/08/09 为条件项。

## 2. 需医学确认的 4 项（D4 范围）

| 项 | 现值 | 为什么需要确认 | 确认前的风险控制 |
|---|---|---|---|
| `spo2LowThreshold=88` | 88 | 直接影响夜间/次日 AR-09 触达的人群规模 | 话术只说「低于 88%」，不给分度、不诊断 |
| `spo2LowMinutes=12` | 12 | 决定「低氧累计时长」是否成立 | 阈值不对外展示，仅用于触发 |
| `leakP95Watch=24` | 24 | 厂商漏气口径差异大 | UI 不露数值，只说「漏气偏高」 |
| AR-09 是否穿透 | 不穿透 | 医学决策（#65） | 见 `03-ar-09-night-penetration.md` |

## 3. `RULE_VERSION` 留痕建议

1. **现状**：`defaultRegistry` 起始版本为 `v2`；17 项仍标 `placeholder`。
2. **M0 冻结方式**：数值不变，仅把 `THRESHOLD_PROVENANCE` 由 `placeholder` 改为 `confirmed`，并升到 **`v3`**（`ThresholdRegistry` 只对数值变化自动升版，provenance 变更需显式 `update` 或手工版本号），冻结记录写入 M0 关闸单。
3. **落库要求**：每次判定留痕必须带 `rule_version`；阈值快照（`snapshots`）随版本一并保留，便于回溯「当时用的是哪版」。
4. **后续改动**：任何单值调整走 `registry.update()` → 自动 `v4`、`v5`…；禁止直接改常量。若数值与 provenance 同时变更，只升一次版本。
5. **审计对齐**：`audit_logs.rule_version` 与埋点中的规则版本必须同源，禁止各写各的。

## 4. 验收口径

| 检查 | 通过标准 |
|---|---|
| 台账完整性 | 17 项与 `DEFAULT_THRESHOLDS` 键一一对应，无遗漏、无多余 |
| 来源可追溯 | 每项至少一个出处（PRD 编号 / 修订稿条目 / SIM-THR 登记） |
| 签字状态 | 医学 10 项有签字人；服务 7 项有运营确认人；07/08/09 标注条件 |
| 版本留痕 | 冻结后 `RULE_VERSION=v3`，`snapshots` 含本次快照，`audit_logs` 可回查 |
| 不改数值 | M0 冻结不调整任何现有取值（除负责人另行拍板） |
