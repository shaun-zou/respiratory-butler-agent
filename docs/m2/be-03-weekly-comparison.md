# M2-2 BE-03 周报对比基线服务（FR-RPT-05）

> 分支：`feat/m2-2-be-03`（从 `feat/m2-2-data-01` 的 `0a5bc8a` 切；main 保持 `f309293`）
> 依据：`docs/m2/m2-task-breakdown.md#L37`（BE-03）、`docs/m2/m2-scope.md#L47`/`#L88`（S2 / D-9）、PRD V1.3.5 `FR-RPT-05`
> 性质：服务与接口交付，不是医学判定；E-1 / E-2 / E-3 状态不变，不代表 M2 通过

## 1. 范围

| 类别 | 内容 |
|---|---|
| 交付 | 自身历史对比（与 M1 近 14 晚基线同源）+ 人群分位接口（样本门槛与降级）+ 用户主动追问埋点 |
| 不做 | FE-05 展示卡、月报本体（FR-RPT-03，P2）、人群数据源接入（D-9 未确认）、推送/调度、跨用户比较 |
| 不改 | `src/lib/guard/**`、`thresholds.ts`（88 / 12 等）、AR-09 夜间不穿透、血氧去重语义、M1 周报与指标接口 |

## 2. 口径（逐条对应 PRD FR-RPT-05）

| PRD 条款 | 实现 | 代码 |
|---|---|---|
| 第 1) 条：默认开启自身历史对比；近 14 天滚动基线，展示变化方向与幅度 | `surface` 缺省 `weekly`；三个指标（使用时长 / AHI / 漏气）的基线与趋势直接复用 M1 `buildMetricDetail`（`DEFAULT_WINDOW_NIGHTS = 14`），方向与幅度沿用前后半段口径（<4 晚只陈述） | `src/lib/reports/comparison.ts#L251-L301`、`#L353-L382`、`src/lib/reports/metric-detail.ts#L210-L269` |
| 第 2) 条：人群对比为辅助；样本量与来源可标注时给分位区间，并标注「人群数据来自 X，样本 N，仅供参照」 | `POPULATION_MIN_SAMPLE = 100`；`available` 时输出 P25 / P50 / P75 与所在区间，`note` 固定带来源、样本量、「仅供参照」「不做人群定级」 | `comparison.ts#L303-L351`、`#L232-L249` |
| 第 3) 条：人群对比只出现于月报与用户主动追问，不进入晨间摘要 | `populationAllowedOn()` 只放行 `monthly` / `user_ask`；`weekly` / `morning` 返回 `not_requested`，人群字段全 `null` | `comparison.ts#L37`、`#L216-L230` |
| 异常分支：人群基线不可用或来源不可标注 → 只做自身对比并说明「暂无可靠人群参照」 | 来源为空、样本量缺失非正数 → `source_unavailable`，`note` 固定「暂无可靠人群参照，只做自身历史对比。」；样本 <100 → `sample_below_threshold`；自身历史始终完整 | `comparison.ts#L216-L249`、`#L303-L351` |
| 异常分支：用户要求与家人 / 病友比较 → 只允许自身历史对比，不跨用户比较 | 服务层不读取任何其他用户数据；人群分位只接受外部注入的聚合快照（本轮恒为 `null`） | `comparison.ts#L65-L80`、`src/app/api/reports/weekly/comparison/route.ts#L88-L93` |
| 缺失不填 0、不推测 | 指标无值 → `windowAverage = null`、`baselineDeviation = null`、人群分位全 `null`；文案「本周没有可用的 X 数据，不参与对比」「缺失不补 0，也不做推测」 | `comparison.ts#L251-L276`、`#L353-L382` |

补充约束：

- **14 晚口径与回退标注不变**：基线、`isAbsoluteFallback`、`nightsNeeded`、`sourceLabel` 全部取自 M1 `buildMetricDetail`，不足 14 晚仍回退绝对标准并标注「还差 N 晚」，未新增第二套窗口或门槛。
- **不新增诊断或个体判断**：只输出数值、样本晚数、区间位置；文案不含因果措辞与「正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈」等分档词（测试锁定）。
- **界面**：本任务不含界面（FE-05 独立），因此不涉及 320 宽 / 1.5 倍字号 / 44pt 改动。

## 3. 接口

```text
GET /api/reports/weekly/comparison?surface=weekly|monthly|morning|user_ask&device=SIM-001&user=&cohort=&session=
```

- 取数：最近 14 个治疗夜（`is_nap=false`），指标由 `computeNightMetrics` 计算，页面不重算。
- 返回：`{ empty, comparison }`，`comparison` 主要字段：

| 字段 | 说明 |
|---|---|
| `reportType` | `weekly` / `monthly`（月报位预留，月报本体不在 M2） |
| `surface` | 回显对比位置，决定人群对比是否放开 |
| `window` / `windowNights` / `sampleNights` | 数据范围、固定 14 晚、A/B 级有效晚数（与 `/api/reports/weekly` 一致） |
| `self[]` | `windowAverage`、`baseline{p50,p90,source,isAbsoluteFallback,nightsNeeded}`、`baselineDeviation`、`trend`、`text`、`note` |
| `population` | `status` / `available` / `source` / `sampleSize` / `minSample` / `items[]`（P25–P75、`band`）/ `note` |
| `caliber` | 口径说明、范围、样本晚数、规则版本 |
| `isPlaceholder` | 示例数据标记，与周报载荷一致 |

非法 `surface` 返回 400，不静默降级。

## 4. 数据层

- **本轮无迁移**：不新增表 / 列，不改历史迁移；只用 `telemetry_segments` 只读查询，SQL 无 PGlite / Postgres 方言差异。
- 人群快照暂不落库：D-9（来源 / 样本口径）未确认前不建表、不写种子、不内置任何人群样本；接入时需**新增独立迁移**（前滚 + `drizzle/rollback/*.down.sql` 回滚 + 双驱动演练），不改本任务的只读接口契约。
- 升级 / 回滚路径：无 schema 变更 → 回退应用版本即可；`verify:pg` 仍为 19 张表，迁移记录 `idx=7` 未变。

## 5. AC 追溯

| # | 验收点 | 判定口径（代码事实） | 测试证据 | 对应 AC / 需求 |
|---|---|---|---|---|
| 1 | 自身历史对比默认开启，14 晚口径与 M1 同源 | 对比窗口、样本晚数、基线与 `/api/reports/weekly` 一致；`windowNights=14` 不因对比改变 | `tests/db/weekly-comparison-route-be03.test.ts#L63-L76`；`tests/reports/weekly-comparison-be03.test.ts#L83-L108` | FR-RPT-05 第 1) 条 |
| 2 | 不足 14 晚的回退 / 标注不变 | 基线字段与 `buildMetricDetail` 逐字段相等；`isAbsoluteFallback`、`nightsNeeded`、note 保留 M1 文案 | `tests/reports/weekly-comparison-be03.test.ts#L110-L134`；`tests/db/weekly-comparison-route-be03.test.ts#L78-L95` | **AC-23（只记录）**、S2 |
| 3 | 人群对照只在样本 ≥100 且来源可标注时展示 | `POPULATION_MIN_SAMPLE=100`；`available` 时给 P25–P75 与区间位置 | `tests/reports/weekly-comparison-be03.test.ts#L209-L234` | FR-RPT-05 第 2) 条、D-9 |
| 4 | 样本 <100 不展示人群对照 | `sample_below_threshold`，分位与当前值全 `null`，note 说明样本不足 | `tests/reports/weekly-comparison-be03.test.ts#L194-L207` | BE-03 验收列 |
| 5 | 目标缺失降级自身历史 | 来源 / 样本量不可标注 → `source_unavailable` +「暂无可靠人群参照」；自身历史保持可用 | `tests/reports/weekly-comparison-be03.test.ts#L236-L250`；`tests/db/weekly-comparison-route-be03.test.ts#L120-L148` | FR-RPT-05 异常分支 |
| 6 | 人群对比不进入周报 / 晨间摘要 | `weekly` / `morning` 一律 `not_requested`，人群字段全 `null` | `tests/reports/weekly-comparison-be03.test.ts#L175-L192`；`tests/db/weekly-comparison-route-be03.test.ts#L112-L118` | FR-RPT-05 第 3) 条 |
| 7 | 缺失一律 `null`，不写 0、不推测 | 无值指标 `windowAverage / baselineDeviation / 分位` 均 `null`；无设备返回 `empty` 且不补 0 | `tests/reports/weekly-comparison-be03.test.ts#L136-L147`；`tests/db/weekly-comparison-route-be03.test.ts#L97-L109` | **AC-12（回归）** |
| 8 | 只做趋势与对比呈现，无因果 / 诊断化措辞 | 全量文案 `hasCausalTerm=false`，无「正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈」 | `tests/reports/weekly-comparison-be03.test.ts#L276-L294` | **AC-28（回归）**、报告章设计约束 |
| 9 | AC-19：埋点口径与属性完整 | 仅用户主动追问落 `rpt_insight_followup`（PRD 报告后追问事件），属性含 `followup_type / report_type / population_status / sample_size / window_nights / sample_nights / rule_version`；不新增事件名与指标口径；周报生成 / 查看事件（MB-3）归 BE-01，本服务不重复上报 | `tests/reports/weekly-comparison-be03.test.ts#L296-L325`；`tests/db/weekly-comparison-route-be03.test.ts#L120-L148` | **AC-19** |
| 10 | 非法 surface 不静默降级 | `parseComparisonSurface` 返回 `null` → 400 | `tests/reports/weekly-comparison-be03.test.ts#L262-L273`；`tests/db/weekly-comparison-route-be03.test.ts#L158-L161` | 接口契约 |

明确不在本任务：AC-16（性能，无界面 / 无新首屏）、AC-20a（无障碍，无界面）、AC-25（溯源，属 FR-RPT-08/BE-06）。

## 6. 待产品 / 医学 / 运营确认的假设项

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | **D-9 同龄人群对比样本来源**（自有设备分布 / 公开流行病学 / 合作机构） | 不接入、不建表、不内置样本；接口一律 `source_unavailable` 降级，标签预留 | 运营 + 合规 |
| 2 | 人群样本门槛 100 | 采用 `m2-scope.md` D-9 推荐值 100，未签认 | 运营 + 医学 |
| 3 | 人群分位的年龄段与算法（P25/P50/P75 只给区间，不定级） | 只消费外部注入的聚合快照，来源与口径由数据提供方标注 | 运营 + 医学 |
| 4 | 「用户主动询问别人怎么样」如何映射为 `surface=user_ask` | 本任务只提供接口位；意图识别 / 追问路由归 RE-04 / BE-06（FR-RPT-08） | 产品 |
| 5 | 月报位（`surface=monthly`）是否允许使用 | 已预留并通过门槛校验；月报本体（FR-RPT-03，P2）不在 M2 | 产品 |
| 6 | 焦虑中止对比、禁止跨用户比较 | 服务层不读取其他用户数据；情绪中止属对话层（BE-06 / FE-05）实现 | 产品 + 医学 |

## 7. 门禁结果（Linux，覆盖 `.npmrc` 的 Windows script-shell）

```bash
npm test --script-shell=/bin/bash          # 157 文件 / 2198 用例通过
npm run typecheck --script-shell=/bin/bash # 通过
npm run acceptance --script-shell=/bin/bash# P0 门禁通过；AC-16~AC-28 可执行项通过率 1
npm run build --script-shell=/bin/bash     # 成功（含 /api/reports/weekly/comparison）
npm run verify:pg --script-shell=/bin/bash # 14/14 通过，19 张表未变
```

## 8. 已知差异登记（只登记，不改冻结文档）

1. `docs/m2/m2-architecture-review.md#L295` 把 `BE-03` 记为「配额与免打扰服务」（旧编号）；`docs/m2/m2-task-breakdown.md#L37` 已把 BE-03 定为「周报对比基线服务（FR-RPT-05）」、BE-08 为通知配额服务。本分支按任务表与任务指令执行，差异建议 M2-5 门禁统一。
2. 同复核文 `#L51`（A-6）称 FR-RPT-05 无任务，属任务表补齐前的旧结论；本任务已补 BE-03（服务）与 FE-05（展示，另分支）。
