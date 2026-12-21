# M2-2 BE-03 周报对比基线服务（FR-RPT-05）

> 分支：`feat/m2-2-be-03`（从 `feat/m2-2-data-01` 的 `0a5bc8a` 切；main 保持 `f309293`）
> 依据：`docs/m2/m2-task-breakdown.md#L37`（BE-03）、`docs/m2/m2-scope.md#L47`/`#L88`（S2 / D-9）、PRD V1.3.5 `FR-RPT-05`
> 性质：服务与接口交付，不是医学判定；E-1 / E-2 / E-3 状态不变，不代表 M2 通过

## 1. 范围

| 类别 | 内容 |
|---|---|
| 交付 | 周报自身历史对比（与 M1 近 14 晚基线同源）+ 人群分位接口（样本门槛与降级）+ 用户主动追问埋点 |
| 不做 | FE-05 展示卡、**月报本体（FR-RPT-03，P2）与月报 30 天对比**、人群数据源接入（D-9 未确认）、推送/调度、跨用户比较 |
| 不改 | `src/lib/guard/**`、`thresholds.ts`（88 / 12 等）、AR-09 夜间不穿透、血氧去重语义、M1 周报与指标接口 |

## 2. 口径（逐条对应 PRD FR-RPT-05）

| PRD 条款 | 实现 | 代码 |
|---|---|---|
| 第 1) 条：默认开启自身历史对比；**周报近 14 天**滚动基线，展示变化方向与幅度 | `surface` 缺省 `weekly`；三个指标（使用时长 / AHI / 漏气）的基线与趋势直接复用 M1 `buildMetricDetail`（`DEFAULT_WINDOW_NIGHTS = 14`），方向与幅度沿用前后半段口径（<4 晚只陈述） | `comparison.ts#L270`、`#L374`、`src/lib/reports/metric-detail.ts#L210-L269` |
| 第 1) 条后半：**月报近 30 天** | 未实现：服务入参 surface 明确排除 `monthly`；`surface=monthly` 返回 400 + `reason=monthly_not_available`，不返回 14 晚载荷（承接 FR-RPT-03，见 §6 第 4 项 / §8 第 3 条） | `comparison.ts#L33-L44`、`src/app/api/reports/weekly/comparison/route.ts#L78-L89` |
| 第 2) 条：人群对比为辅助；样本量与来源可标注时给分位区间，并标注「人群数据来自 X，样本 N，仅供参照」 | `POPULATION_MIN_SAMPLE = 100`；`available` 时输出 P25 / P50 / P75 与所在区间，`note` 固定带来源、样本量、「仅供参照」「不做人群定级」 | `comparison.ts#L322`、`#L251` |
| 第 3) 条：人群对比只出现于月报与用户主动追问，不进入晨间摘要 | 月报未实现 → `populationAllowedOn()` 只放行 `user_ask`；`weekly` / `morning` 返回 `not_requested`，人群字段全 `null` | `comparison.ts#L51-L53`、`#L235-L249` |
| 异常分支：人群基线不可用或来源不可标注 → 只做自身对比并说明「暂无可靠人群参照」 | 来源为空、样本量缺失非正数 → `source_unavailable`，`note` 固定「暂无可靠人群参照，只做自身历史对比。」；样本 <100 → `sample_below_threshold`；自身历史始终完整 | `comparison.ts#L235`、`#L322` |
| 异常分支：用户要求与家人 / 病友比较 → 只允许自身历史对比，不跨用户比较 | 服务层不读取任何其他用户数据；人群分位只接受外部注入的聚合快照（本轮恒为 `null`） | `comparison.ts#L79`、`route.ts#L102-L108` |
| 缺失不填 0、不推测 | 指标无值 → `windowAverage = null`、`baselineDeviation = null`、人群分位全 `null`；文案「本周没有可用的 X 数据，不参与对比」「缺失不补 0，也不做推测」 | `comparison.ts#L270`、`#L374` |

补充约束：

- **14 晚口径与回退判定不变**：基线数值、`isAbsoluteFallback`、`nightsNeeded`、`sourceLabel` 全部取自 M1 `buildMetricDetail`，不足 14 晚仍回退绝对标准并标注「还差 N 晚」，未新增第二套窗口或门槛。
- **措辞差异（不是「文案均不变」）**：基线相关的 `sourceLabel`（如「绝对标准（个人基线未建立）」）由 M1 原样透出；对比服务自写的是一句话陈述与标注——`text` 取 M1 `trend.text`，回退时 `note` 为新写措辞「个人基线未建立（近 14 晚还差 N 晚），当前用绝对标准对照。」，与 M1 指标详情的 note 文案不同但语义一致，M1 页面文案未被修改。
- **不新增诊断或个体判断**：只输出数值、样本晚数、区间位置；文案不含因果措辞与「正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈」等分档词（测试锁定）。
- **界面**：本任务不含界面（FE-05 独立），因此不涉及 320 宽 / 1.5 倍字号 / 44pt 改动。

## 3. 接口

```text
GET /api/reports/weekly/comparison?surface=weekly|morning|user_ask&device=SIM-001&user=&cohort=&session=
```

- 取数：最近 14 个治疗夜（`is_nap=false`），指标由 `computeNightMetrics` 计算，页面不重算。
- 月报：`surface=monthly` 返回 **400** `{ error, reason: 'monthly_not_available', detail }`，不返回 `comparison`。
- 返回：`{ empty, comparison }`，`comparison` 主要字段：

| 字段 | 说明 |
|---|---|
| `reportType` | 固定 `weekly`（月报未实现）；`morning` / `user_ask` 同样回显 `weekly`，契约语义见 §9 P2-3 与 BE-06 新增的 `reportTypeScope` / `surfaceRole` / `reportTypeNote` |
| `reportTypeScope` / `surfaceRole` / `reportTypeNote` | BE-06 新增（向后兼容）：`reportType` 只表示数据本体（周报 14 晚），`surface` 只表示对比出现位置；取值分别为 `underlying_report` / `placement` / 白话说明 |
| `followupId` | BE-06 新增：仅 `surface=user_ask` 回显，与 `rpt_insight_followup` 的 `followup_id` 同值；调用方可带该 id 到 `/api/reports/followup` 回填 `followup_action` |
| `surface` | 回显对比位置，决定人群对比是否放开（只有 `user_ask` 放开） |
| `window` / `windowNights` / `sampleNights` | 数据范围、固定 14 晚、A/B 级有效晚数（与 `/api/reports/weekly` 一致） |
| `self[]` | `windowAverage`、`baseline{p50,p90,source,isAbsoluteFallback,nightsNeeded}`、`baselineDeviation`、`trend`、`text`、`note` |
| `population` | `status` / `available` / `source` / `sampleSize` / `minSample` / `items[]`（P25–P75、`band`）/ `note` |
| `caliber` | 口径说明、范围、样本晚数、规则版本 |
| `isPlaceholder` | 示例数据标记，与周报载荷一致 |

非法 `surface`（未知值）返回 400，不静默降级。

## 4. 数据层

- **本轮无迁移**：不新增表 / 列，不改历史迁移；只用 `telemetry_segments` 只读查询，SQL 无 PGlite / Postgres 方言差异。
- 人群快照暂不落库：D-9（来源 / 样本口径）未确认前不建表、不写种子、不内置任何人群样本；接入时需**新增独立迁移**（前滚 + `drizzle/rollback/*.down.sql` 回滚 + 双驱动演练），不改本任务的只读接口契约。
- 升级 / 回滚路径：无 schema 变更 → 回退应用版本即可；`verify:pg` 仍为 19 张表，迁移记录 `idx=7` 未变。
- 月报 30 天窗口同样不落库、不复用：需要 30 夜基线时必须改 M1 `buildMetricDetail` / 新增月报模块，本任务明确不做（见 §6 第 4 项）。

## 5. AC 追溯

| # | 验收点 | 判定口径（代码事实） | 测试证据 | 对应 AC / 需求 |
|---|---|---|---|---|
| 1 | 自身历史对比默认开启，14 晚口径与 M1 同源 | 对比窗口、样本晚数、基线与 `/api/reports/weekly` 一致；`windowNights=14` 不因对比改变 | `tests/db/weekly-comparison-route-be03.test.ts#L63-L76`；`tests/reports/weekly-comparison-be03.test.ts#L84-L109` | FR-RPT-05 第 1) 条 |
| 2 | 不足 14 晚的回退 / 标注不变（措辞差异见 §2） | 基线字段与 `buildMetricDetail` 逐字段相等；`isAbsoluteFallback`、`nightsNeeded` 保留 M1 判定，note 用对比服务措辞并含「还差 N 晚」 | `tests/reports/weekly-comparison-be03.test.ts#L111-L135`；`tests/db/weekly-comparison-route-be03.test.ts#L78-L95` | **AC-23（只记录）**、S2 |
| 3 | 人群对照只在样本 ≥100 且来源可标注时展示 | `POPULATION_MIN_SAMPLE=100`；`available` 时给 P25–P75 与区间位置 | `tests/reports/weekly-comparison-be03.test.ts#L210-L235` | FR-RPT-05 第 2) 条、D-9 |
| 4 | 样本 <100 不展示人群对照 | `sample_below_threshold`，分位与当前值全 `null`，note 说明样本不足 | `tests/reports/weekly-comparison-be03.test.ts#L195-L208` | BE-03 验收列 |
| 5 | 目标缺失降级自身历史 | 来源 / 样本量不可标注 → `source_unavailable` +「暂无可靠人群参照」；自身历史保持可用 | `tests/reports/weekly-comparison-be03.test.ts#L237-L251`；`tests/db/weekly-comparison-route-be03.test.ts#L120-L150` | FR-RPT-05 异常分支 |
| 6 | 人群对比不进入周报 / 晨间摘要 | `weekly` / `morning` 一律 `not_requested`，人群字段全 `null` | `tests/reports/weekly-comparison-be03.test.ts#L176-L193`；`tests/db/weekly-comparison-route-be03.test.ts#L112-L118` | FR-RPT-05 第 3) 条 |
| 7 | 月报 30 天未落地：明确 400，不用 14 晚冒充 | 路由在取数前拦截 `monthly`，返回 `reason=monthly_not_available` 且无 `comparison`；服务入参类型排除 `monthly` | `tests/db/weekly-comparison-route-be03.test.ts#L152-L165`；`tests/reports/weekly-comparison-be03.test.ts#L253-L262` | FR-RPT-05 第 1) 条（月报部分）、接口契约 |
| 8 | 缺失一律 `null`，不写 0、不推测 | 无值指标 `windowAverage / baselineDeviation / 分位` 均 `null`；无设备返回 `empty` 且不补 0 | `tests/reports/weekly-comparison-be03.test.ts#L137-L148`；`tests/db/weekly-comparison-route-be03.test.ts#L97-L109` | **AC-12（回归）** |
| 9 | 只做趋势与对比呈现，无因果 / 诊断化措辞 | 全量文案 `hasCausalTerm=false`，无「正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈」 | `tests/reports/weekly-comparison-be03.test.ts#L277-L295` | **AC-28（回归）**、报告章设计约束 |
| 10 | AC-19：BE-03 可闭环的埋点属性齐全，缺失可被运行时拦截 | 仅用户主动追问落 `rpt_insight_followup`（PRD 报告后追问事件）。BE-03 可确定并上报：`followup_type`、`followup_action`（BE-06 起显式三值：`unknown` / `action_taken` / `no_action`，本服务发起追问时写 `unknown`）、`followup_id`（BE-06 幂等键）、`report_type`、`surface`、`population_status`、`population_sample_size`、`population_source`、`window_nights`、`sample_nights`、`quality`（跨多夜无单一等级，固定 `null`，原因见模块头）、`rule_version`。`followup_type` / `followup_action` 已登记为**必填**，缺失在 `Tracker` 运行时抛 `TrackingError`。周报生成 / 查看事件（MB-3）归 BE-01；「是否产生后续动作」的取值与回填归 BE-06 | `tests/reports/weekly-comparison-be03.test.ts#L301-L348`；`tests/db/weekly-comparison-route-be03.test.ts#L130-L163` | **AC-19** |
| 11 | 非法 surface 不静默降级 | `parseComparisonSurface` 返回 `null` → 400 | `tests/reports/weekly-comparison-be03.test.ts#L264-L274`；`tests/db/weekly-comparison-route-be03.test.ts#L167-L170` | 接口契约 |

明确不在本任务：AC-16（性能，无界面 / 无新首屏）、AC-20a（无障碍，无界面）、AC-25（溯源，属 FR-RPT-08/BE-06）。
AC-19 说明：BE-03 只对「本次请求能确定的属性」负责，「后续动作」与追问幂等由 BE-06 承接（§9），不宣称整条追问链路属性完整。

## 6. 待产品 / 医学 / 运营确认的假设项（共 6 项）

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | **D-9 同龄人群对比样本来源**（自有设备分布 / 公开流行病学 / 合作机构） | 不接入、不建表、不内置样本；接口一律 `source_unavailable` 降级，标签预留 | 运营 + 合规 |
| 2 | 人群样本门槛 100 | 采用 `m2-scope.md` D-9 推荐值 100，未签认 | 运营 + 医学 |
| 3 | 人群分位的年龄段与算法（P25/P50/P75 只给区间，不定级） | 只消费外部注入的聚合快照，来源与口径由数据提供方标注 | 运营 + 医学 |
| 4 | **月报 30 天口径偏差**：FR-RPT-05 要求月报近 30 天，本任务只做周报近 14 天 | `surface=monthly` 返回 400 `monthly_not_available`，不返回 14 晚载荷；30 夜基线需新增月报模块（不改 M1 `buildMetricDetail`），承接任务 **FR-RPT-03** | 产品 |
| 5 | 「用户主动询问别人怎么样」如何映射为 `surface=user_ask` | 本任务只提供接口位；意图识别 / 追问路由归 RE-04 / BE-06（FR-RPT-08） | 产品 |
| 6 | 焦虑中止对比、禁止跨用户比较 | 服务层不读取其他用户数据；情绪中止属对话层（BE-06 / FE-05）实现 | 产品 + 医学 |

## 7. 门禁结果（Linux，覆盖 `.npmrc` 的 Windows script-shell）

```bash
npm test --script-shell=/bin/bash          # 157 文件 / 2199 用例通过
npm run typecheck --script-shell=/bin/bash # 通过
npm run acceptance --script-shell=/bin/bash# P0 门禁通过；AC-16~AC-28 可执行项通过率 1
npm run build --script-shell=/bin/bash     # 成功（含 /api/reports/weekly/comparison）
npm run verify:pg --script-shell=/bin/bash # 14/14 通过，19 张表未变
```

## 8. 已知差异登记（只登记，不改冻结文档）

1. `docs/m2/m2-architecture-review.md#L295` 把 `BE-03` 记为「配额与免打扰服务」（旧编号）；`docs/m2/m2-task-breakdown.md#L37` 已把 BE-03 定为「周报对比基线服务（FR-RPT-05）」、BE-08 为通知配额服务。本分支按任务表与任务指令执行，差异建议 M2-5 门禁统一。
2. 同复核文 `#L51`（A-6）称 FR-RPT-05 无任务，属任务表补齐前的旧结论；本任务已补 BE-03（服务）与 FE-05（展示，另分支）。
3. FR-RPT-05 的月报 30 天口径与 PRD 待确认问题 1（人群数据来源）均未闭环；前者由 FR-RPT-03 承接（§6 第 4 项），后者由 D-9 承接（§6 第 1 项）。本节是编号与文档差异的唯一登记处。

## 9. 遗留 P2 / 承接任务（BE-06 已收口，登记结果）

| # | 遗留项 | 现状与原因 | 承接方与收口 |
|---|---|---|---|
| P2-1 | 追问事件未按请求幂等 | 原 `dedupeKey` 含 `ts_client`，同一逻辑追问重复调用会重复落库 | **BE-06 已收口**：`rpt_insight_followup` 去重键改为 `事件名|user|session|followup_id`；BE-03 `user_ask` 同步带派生 `followup_id`；`followup_action` 由 `null` 改为显式 `unknown`，并支持后续回填 `action_taken` / `no_action`。见 `docs/m2/be-06-followup-drilldown.md` §4.1–§4.2 |
| P2-2 | `device` 参数无归属校验 | 任意设备序列号都可查询对比结果 | **BE-06 已收口**：未登记 404 `device_not_found`、与显式 user 不符 403 `device_not_owned`；comparison 与 followup 接口均生效。其他报告接口未覆盖，登记在 BE-06 文档 §8 第 7 项 |
| P2-3 | `surface=morning/user_ask` 回显 `reportType=weekly` | 字段语义未在契约层说明 | **BE-06 已收口**：新增 `reportTypeScope='underlying_report'`、`surfaceRole='placement'`、`reportTypeNote`；既有字段与取值不变，向后兼容。见 `docs/m2/be-06-followup-drilldown.md` §4.4 |
