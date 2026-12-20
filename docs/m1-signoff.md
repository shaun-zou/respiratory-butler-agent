# M1 五方会签记录（仿真口径）

> 基线：main `3509a06` + 本分支 `8fa93c8` / `0158ce9` / `4950bb5` + PRD V1.3.5 + M0 收口包
> 会签日期：2026-12-20
> 性质：**模拟签字**，用于仿真开发口径留痕；不替代真实会签。真实签字列为空，任何人不得代签。
> 关联：`docs/m1-gate-closure.md`、`SIM-M1-01`（`docs/compliance/simulated-review/register.md`）、`SIM-M0-01`

## 1. 会签范围

| 项 | 内容 |
|---|---|
| 验收项 | AC-01～AC-15、AC-26～AC-33（AC-26～28 归 M1；AC-31 仅 T-3 基础包） |
| 场景 | AA-1～AA-7、PB-3 入口卡与首次打开分流（AC-32/AC-33） |
| 话术与声明 | AR-01～AR-26（含 AR-25 定稿）、SA-1～SA-6、LB-1～LB-4 |
| 地基 | 13 项占位符（confirmed 5 / simulated 8 / pending 0）、17 项阈值 v3、AR-09 不穿透 |
| 复诊材料 | 1–2 页仿真版式；完整流程编排归 M2 |

## 2. 会签结论

**M1 仿真关闸（工程口径，3 条外部例外）。**

五方在仿真口径下无阻塞意见；因 3 条外部例外未关闭，本会签**不构成**验收通过，也不构成灰度或上线许可，不得据此对外宣称已通过验收。

## 3. 五方签字

| # | 角色 | 模拟签字 | 模拟签署日期 | 关注点与意见 | 真实签字 | 真实签署日期 |
|---|---|---|---|---|---|---|
| S-01 | 产品 | 模拟-产品（仿真） | 2026-12-20 | 范围与 PRD V1.3.5 一致；AC-31 仅 T-3 基础包、完整编排留 M2；AC-13 仅内部走查，列为 E-1 | **（空）** | **（空）** |
| S-02 | 算法 | 模拟-算法（仿真） | 2026-12-20 | 评测集 E1 1200 / E2 246；`intent_confidence_threshold=0.7`、`kb_similarity_threshold=0.75` 仍为 simulated（E-2） | **（空）** | **（空）** |
| S-03 | 客户端 | 模拟-客户端（仿真） | 2026-12-20 | AC-32 入口卡（0 消息 0 请求、3 话题卡、点选/双击只发一次）与 AC-33 cohort 持久化符合实现；夜间穿透维持「通知 + 站内强标记」 | **（空）** | **（空）** |
| S-04 | 注册合规 | 模拟-注册合规（仿真） | 2026-12-20 | AR-25/AR-26、SA-3/SA-5/SA-6 口径可用；SA-5 的 `wait_min / reply_hour` 已 confirmed；AR-09 不穿透不出分度 | **（空）** | **（空）** |
| S-05 | 服务运营 | 模拟-服务运营（仿真） | 2026-12-20 | 服务时段 09:00–21:00、工单 1 年、危机记录 3 年、MC-4 ≥18 个月已确认；容量类 3 项仍 simulated（E-2） | **（空）** | **（空）** |

> 真实签字行的「（空）」为刻意留空，表示尚未取得真实签字；不得填模拟值、不得由他人代签。

## 4. 证据清单

| # | 证据 | 位置 |
|---|---|---|
| 1 | PRD V1.3.5 AC 表与里程碑门禁 | `PRD-V1.3-修订版.docx`（T133–T136） |
| 2 | 13 项占位符台账与三态 | `docs/m0-closeout/01-placeholder-ledger.md` |
| 3 | 17 项阈值与 v3 留痕建议 | `docs/m0-closeout/02-threshold-register.md` |
| 4 | AR-09 不穿透结论 | `docs/m0-closeout/03-ar-09-night-penetration.md` |
| 5 | M0 收口结论（仿真过 / 生产红） | `docs/m0-closeout/README.md` |
| 6 | M1 关闸记录 | `docs/m1-gate-closure.md` |
| 7 | 审核登记（SIM-M0-01、SIM-M1-01、SIM-COPY-03） | `docs/compliance/simulated-review/register.md` |
| 8 | PB-3 入口验收步骤 | `docs/validation/user-validation-kit.md`（T7，v1.11） |
| 9 | 工程门禁输出 | `npm test` / `npm run acceptance` / `npm run typecheck` / `npm run check:placeholders` / `npm run check:placeholders:prod` —— **已回填**，见 `docs/m1-gate-closure.md` §3 第 13 项（141 文件 / 2008 用例；acceptance P0 通过；typecheck 通过；build 成功） |
| 10 | AC-13 模拟走查记录（非真实用户） | `docs/validation/ac13-walkthrough.md` |

## 5. 外部例外（本会签不覆盖）

| ID | 例外 | 关闭条件 | 责任方 |
|---|---|---|---|
| E-1 | AC-13 真实用户复验未做 | ≥5 名真实用户复测并替换仿真证据 | 产品 + 质量 |
| E-2 | 8 项 `simulated` 占位符未替换 | 替换真实值或经确认转 `confirmed`；生产门禁 exit 0 | 运营 / 算法 / 医学 |
| E-3 | 17 项阈值缺真实签字 | 医学 10 项、运营 7 项签字（含 07/08/09 条件项） | 医学 + 运营 |

## 6. 生效与失效

- 生效条件：五方模拟签字齐全 + 证据清单 1–10 可查（第 9 项已回填、第 10 项为模拟走查记录）。
- 自动失效：PRD 升版导致 AC 表或门禁口径变化、外部例外关闭状态变化、或任一 P0 缺陷新增。
- 失效后需重新会签；不得沿用旧签字。
