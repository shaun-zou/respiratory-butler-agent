# M2-2 FE-05 对比基线展示卡验收追溯

> 分支：`feat/m2-2-fe-05`（从 `feat/m2-2-be-03` 的 `b52eb50` 切；main 保持 `f309293`）
> 依据：`docs/m2/m2-task-breakdown.md#L38`（FE-05）、`docs/m2/m2-scope.md#L47`（S2）、`docs/m2/m2-architecture-review.md`、`docs/m2/be-03-weekly-comparison.md#L34`（接口契约）
> 性质：展示层交付，只消费 BE-03 既有接口；不改接口与口径、不改 M1 既有代码；E-1 / E-2 / E-3 状态不变，不代表 M2 通过

## 1. 范围与落点

| 类别 | 内容 |
|---|---|
| 交付 | 周报页「对比基线」卡：自身历史 + 人群参照（可用时）+ 口径说明；不足样本 / 来源不可用时只展示自身历史并标注；对比接口失败时只降级本卡 |
| 代码落点 | 组件 `src/components/WeeklyComparisonCard.tsx`；页面 `src/app/reports/page.tsx`（图表之后、页脚之前） |
| 取数 | `GET /api/reports/weekly/comparison?surface=weekly`，与 `/api/reports/weekly` 并行读取；前端不重算指标、不调用 `user_ask` |
| 不做 | 月报本体与 30 天对比入口（`surface=monthly` 仍 400 `monthly_not_available`）、报告内追问（FE-06 / BE-06）、人群数据源接入（D-9）、推送 / 调度、跨用户比较 |
| 不改 | `src/lib/reports/comparison.ts`、`src/app/api/reports/weekly/comparison/route.ts`、M1 周报与指标接口、`src/lib/guard/**` 与阈值 |

## 2. 逐条 AC 映射

| # | 验收点 | 判定口径（代码事实） | 代码证据 | 测试 / 证据 | 对应 AC / 需求 |
|---|---|---|---|---|---|
| 1 | 自身历史对比默认展示，14 晚口径与周报同源 | 卡片直接渲染接口的 `window` / `windowNights` / `sampleNights` / `self[]`，不重算均值、基线或趋势 | `src/components/WeeklyComparisonCard.tsx#L62-L100` | `tests/ui/weekly-comparison-card-fe05.test.ts#L92-L111`；`docs/m2/fe-05/01-weekly-390.png` | FR-RPT-05 第 1) 条、S2 |
| 2 | 不足 14 晚回退绝对标准时标注，不冒充个人基线 | 原样展示 `note`（含「还差 N 晚」）；偏差前缀按 `baseline.isAbsoluteFallback` 在「较基线」与「与绝对标准相差」间切换 | `src/components/WeeklyComparisonCard.tsx#L32-L51` | `tests/ui/weekly-comparison-card-fe05.test.ts#L113-L118` | **AC-23（只记录）**、FR-RPT-05 第 1) 条 |
| 3 | 缺失一律 `null`，不写 0、不推测 | 指标无值时显示「—（暂无数据）」；`baselineDeviation` 为 `null` 时不渲染偏差 | `src/components/WeeklyComparisonCard.tsx#L88-L93` | `tests/ui/weekly-comparison-card-fe05.test.ts#L160-L177`；`docs/m2/fe-05/07-weekly-390-missing-data.png` | **AC-12（回归）**、BE-03 缺失口径 |
| 4 | 周报位不出现人群对照，也不出现月报 / 30 天入口 | 页面固定 `surface=weekly`；接口返回 `not_requested`，卡片改用「人群参照只在报告内主动追问时提供」的自身历史说明，不复述服务端「月报」措辞 | `src/components/WeeklyComparisonCard.tsx#L25-L26`、`#L51-L54`；`src/app/reports/page.tsx#L23-L27` | `tests/ui/weekly-comparison-card-fe05.test.ts#L120-L127`、`#L196-L212`；`docs/m2/fe-05/01-weekly-390.png` | FR-RPT-05 第 3) 条、本月月报约束 |
| 5 | 来源不可标注：只展示自身历史并给「暂无可靠人群参照」 | `source_unavailable` 时隐藏分位项，保留 `population.note` 与全部自身历史 | `src/components/WeeklyComparisonCard.tsx#L102-L117` | `tests/ui/weekly-comparison-card-fe05.test.ts#L130-L136`；`docs/m2/fe-05/04-weekly-390-source-unavailable.png` | FR-RPT-05 异常分支、D-9 |
| 6 | 样本 <100：不展示人群对照 | `sample_below_threshold` 时不渲染 `items`，note 说明样本不足 100 | `src/components/WeeklyComparisonCard.tsx#L104` | `tests/ui/weekly-comparison-card-fe05.test.ts#L138-L146`；`docs/m2/fe-05/05-weekly-320-font150-sample-below-threshold.png` | BE-03 验收列、D-9 |
| 7 | 人群可用时两组对照可读 | `available` 时逐指标展示当前值、P25 / P50 / P75 与区间位置，沿用「仅供参照 / 不做人群定级」标注 | `src/components/WeeklyComparisonCard.tsx#L104-L117` | `tests/ui/weekly-comparison-card-fe05.test.ts#L148-L158`；`docs/m2/fe-05/06-weekly-390-population-available.png` | FR-RPT-05 第 2) 条 |
| 8 | 无因果、诊断、分档与跨用户比较措辞 | 卡片只排版接口文案；自有文案限定为「对照基线 / 人群参照 / 仅供参照」，无「因为 / 导致 / 正常 / 异常 / 严重 / 确诊 / 治愈」等 | `src/components/WeeklyComparisonCard.tsx` 全文 | `tests/ui/weekly-comparison-card-fe05.test.ts#L187-L193` | **AC-28（回归）**、报告章设计约束 |
| 9 | 320 宽 + 1.5 倍字号不横向溢出 | 容器与行均 `flex-wrap` / `min-w-0` / `break-words`，无 `whitespace-nowrap` / `truncate` / 固定 px 宽度 | `src/components/WeeklyComparisonCard.tsx#L71-L123` | `tests/ui/weekly-comparison-card-fe05.test.ts#L195-L204`；`docs/m2/fe-05/03-weekly-320-font150.png` 及 `evidence.json`（`horizontalOverflow=false`） | **AC-20a** |
| 10 | 可点元素 ≥44pt，含 active / focus-visible 态 | 卡片本身不含按钮 / 链接；接口失败时的「重试」走 `StateBlock`（`min-h-touch` + `active:bg-brand-800`），焦点态由全局 `:focus-visible` 提供 | `src/components/WeeklyComparisonCard.tsx`；`src/app/reports/page.tsx#L94-L107`；`src/components/StateBlock.tsx#L63-L80` | `tests/ui/weekly-comparison-card-fe05.test.ts#L206-L219`；`docs/m2/fe-05/08-weekly-320-font150-comparison-error.png`（`tinyTargets=[]`） | **AC-20a** |
| 11 | 不新增推送与页面加载即上报 | 页面只用 `fetchJson` 读取；无 `Notification` / `serviceWorker` / `push(`；`surface=weekly` 不落 `rpt_insight_followup` | `src/app/reports/page.tsx` | `tests/ui/weekly-comparison-card-fe05.test.ts#L231-L238`；接口侧见 `tests/db/weekly-comparison-route-be03.test.ts#L111-L118` | FR-MON-10、**AC-19（回归）** |
| 12 | 接口失败只降级本卡，不断供 | `Promise.allSettled` 分别处理周报与对比；对比失败时周报正文照常显示，并给重试出口 | `src/app/reports/page.tsx#L19-L35`、`#L96-L107` | `tests/ui/weekly-comparison-card-fe05.test.ts#L249-L254`；`docs/m2/fe-05/08-weekly-320-font150-comparison-error.png` | **AC-21（回归）** |

**AC-16 说明：** 任务表把 FE-05 挂在 AC-16 下，但 AC-16 的测量口径（T-1）未定，按 `m2-scope.md` 不能在本任务判定通过。本卡与周报并行取数、位于图表之后，不新增独立首屏阻塞；最终判定归 QA-01。本节只记录，不宣称 AC-16 通过。

## 3. 明确不在 FE-05 范围

| 编号 / 事项 | 归属 | 说明 |
|---|---|---|
| 月报 30 天对比（FR-RPT-03） | 后续任务 | `surface=monthly` 仍返回 400 `monthly_not_available`；页面不出现月报 / 30 天入口 |
| 报告内追问下钻（FR-RPT-08） | BE-06 / FE-06 | 本卡只做展示，不新增追问入口与对话路由 |
| 人群数据接入与样本口径（D-9） | 运营 + 合规 | 本轮路由不注入任何人群快照，线上实际只展示自身历史与降级说明 |
| 情绪中止对比 | BE-06 / 对话层 | BE-03 文档 §6 第 6 项提到属对话层；周报页无对话状态，本任务不臆造触发条件 |
| AC-16 / AC-19 最终判定 | QA-01 / QA-03 | 本任务只提供界面与事件不新增的证据，不代替门禁判定 |

## 4. 证据与验证

- 用例：`tests/ui/weekly-comparison-card-fe05.test.ts`（5 个 describe / 16 条用例），覆盖自身历史、三种人群状态、缺失不写 0、文案禁区、320 / 1.5 倍字号、页面落点与接口用法。
- 真实浏览器证据（Chrome 157 headless，CDP 设置视口与页面字号）：

| 文件 | 场景 | 观察点 |
|---|---|---|
| `docs/m2/fe-05/01-weekly-390.png` | 390 宽，周报位 | 对比卡在图表之后；自身历史完整；无人群分位；无月报入口 |
| `docs/m2/fe-05/02-weekly-320.png` | 320 宽 | 卡片宽 288px，无横向滚动 |
| `docs/m2/fe-05/03-weekly-320-font150.png` | 320 宽 + 1.5 倍字号 | 卡片宽 272px，`docScrollWidth=320`，无横向溢出 |
| `docs/m2/fe-05/04-weekly-390-source-unavailable.png` | `source_unavailable` | 「暂无可靠人群参照，只做自身历史对比。」自身历史保留 |
| `docs/m2/fe-05/05-weekly-320-font150-sample-below-threshold.png` | `sample_below_threshold` + 320 + 1.5 倍字号 | 「人群样本不足 100」，不显示分位，无溢出 |
| `docs/m2/fe-05/06-weekly-390-population-available.png` | `available` | 当前值与 P25 / P50 / P75 两组对照可读，标注仅供参照 |
| `docs/m2/fe-05/07-weekly-390-missing-data.png` | 指标全缺失 | 三项均「—（暂无数据）」，不出现 0 值 |
| `docs/m2/fe-05/08-weekly-320-font150-comparison-error.png` | 对比接口失败 + 320 + 1.5 倍字号 | 仅对比卡降级，周报正文正常；重试按钮可见 |

- `docs/m2/fe-05/evidence.json`：各场景的视口宽度、`docScrollWidth`、卡片宽度、可点元素尺寸、是否出现「月报 / 30 天」与各降级文案的原始断言值。全部场景 `horizontalOverflow=false`、`bodyHasMonthly=false`、`bodyHas30Days=false`、`tinyTargets=[]`。
- 复跑命令（Linux 需覆盖 `.npmrc` 的 Windows script-shell）：

```bash
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run verify:pg --script-shell=/bin/bash
```

## 5. 需产品 / 运营 / 医学确认项

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | D-9 同龄人群来源、样本门槛 100 与年龄段口径 | 不接入、不内置样本；线上只展示自身历史与降级说明，分位展示能力由组件测试与浏览器 mock 证据覆盖 | 运营 + 合规 + 医学 |
| 2 | 周报位是否允许直接提「月报」 | 本轮不复述服务端 `not_requested` 文案，改为「人群参照只在报告内主动追问时提供」，避免出现月报入口暗示 | 产品 + 合规（PD-02） |
| 3 | 绝对标准回退时是否展示「与绝对标准相差 ±X」 | 本轮展示，但与个人基线严格区分措辞；是否保留需产品 / 医学确认 | 产品 + 医学 |
| 4 | 情绪中止对比的触发与话术 | 周报页无对话状态，本轮不实现；需要时由 BE-06 / FE-06 在对话层承接 | 产品 + 医学 |
| 5 | 月报 30 天对比（FR-RPT-05 月报部分） | 未实现，`surface=monthly` 返回 400；由 FR-RPT-03 承接 | 产品 |

## 6. 已知差异登记（只登记，不改冻结文档）

1. `docs/m2/m2-architecture-review.md#L170` / `#L182` / `#L297` 把 `FE-05` 与 `BE-06` 一起记为「报告内追问下钻」（旧编号）；`docs/m2/m2-task-breakdown.md#L38` 已把 FE-05 定为「对比基线展示」。本分支按任务表与任务指令执行，差异建议 M2-5 门禁统一。
2. 任务表 FE-05 的 AC 列写 `AC-16`；因 T-1 测量口径未定，本文件只记录 AC-16 相关事实（并行取数、不阻塞首屏），不判定通过，最终归 QA-01。
3. BE-03 文档 §9 P2-3 指出 `surface=morning/user_ask` 回显 `reportType=weekly`；FE-05 只消费 `surface=weekly`，不涉及该字段语义，留待 BE-06 / FE-06 对齐。
