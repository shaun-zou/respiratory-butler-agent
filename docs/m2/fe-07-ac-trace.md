# M2-3 FE-07 生活方式 P1 页面验收追溯

> 分支：`feat/m2-3-fe-07`（已更新到基线 `f82edb3`，含 BE-07 的 `0013` 迁移；main 不合、不打 tag）
> 依据：`docs/m2/m2-scope.md`（PG-16 / S5）、`docs/m2/m2-task-breakdown.md`（FE-07）、
> `docs/m2/m2-architecture-review.md`（D-10、FE 只消费 BE-07）、`docs/m2/be-07-lifestyle-service.md` §3 契约 / §5–6 AC / §9 遗留、
> `docs/m2/data-03-lifestyle-model.md` §3 FR 字段映射、`PRD修订稿-V0.2.md#L897`（PG-16）
> 性质：展示与交互层交付，只消费 BE-07 的七个 `/api/lifestyle/*` 契约；不改接口、不改判定、不动 `guard/**`。
> 不新增推送、不新增事件名、不做跨用户比较。E-1 / E-2 / E-3 状态不变，不代表 M2 整体通过。
> 本轮为复核整改（基线更新 + 入口打开 + 恢复/体重/断签接口接线 + 追溯纠偏）。

## 1. 范围与落点

| 类别 | 内容 |
|---|---|
| 交付 | 生活方式 P1 单页：因素选择/主攻与观察 → 本周计划（≤3 微任务，含锁定、版本恢复）→ 三态打卡 → 体重记录（手动/设备）→ 提示（每日 ≤1）→ 归因（非因果、样本不足只展示趋势）→ 断签与暂停到期询问（可确认留痕），含空态、错误态、`ended` 只读 |
| 页面 | `src/app/lifestyle/page.tsx`（PG-16，路由 `/lifestyle`；客户端容器，负责取数与提交） |
| 展示层 | `src/components/LifestylePanel.tsx`（纯展示组件，**不写** `'use client'`，由客户端页面引入） |
| 视图/纯函数 | `src/lib/lifestyle/view.ts`：接口响应 → 视图字段；因素选择 → BE-07 既有入参；缺失口径；归因非因果文案；体重/恢复/询问的展示口径 |
| 取数 | `GET/POST /api/lifestyle/factors`、`GET/POST /api/lifestyle/plans`（`generate` / `adjust` / `status` / `restore` / `ack`）、`GET/PATCH /api/lifestyle/tasks`、`GET/POST /api/lifestyle/checkins`、`POST /api/lifestyle/tips`、`GET/POST /api/lifestyle/attributions`、`GET/POST /api/lifestyle/weights`（均为 BE-07 既有契约） |
| 证据模式 | 可选 `?at=<ISO 带时区>`，只把时间参数原样传给真实接口，用于把「周一 19:30」等判定时刻固定下来；不改规则、不改数据、不替换响应体 |
| 不做 | 下一周计划新建、真实推送/调度、月报/阶段复盘（FR-LIFE-14，P2）、诊断/因果/跨用户比较 |

**首页入口（本轮已按 PG-16 打开）：**

- `src/app/page.tsx` 的「你可以做什么」第 5 项改为 `{ href: '/lifestyle', label: '生活方式', status: '本周计划' }`，不再出现「暂未开放 / opacity / pointer-events-none」。
- `src/lib/agent/capabilities.ts`：生活方式 `available: true`、`status: '本周计划 · 可打卡'`、`pageHref: '/lifestyle'`；对话入口仍保留 `href: '/chat?q=…'`，边界改为「只做行为提示与打卡记录，不承诺改善指标；不做诊断，也不做跨用户比较。」
- `tests/ui/morning-mainline.test.ts`：M1 旧断言「生活方式暂未开放 / 统一进对话」改为 PG-16 独立页断言；`tests/agent/capabilities.test.ts` 同步。
- **口径说明（留痕 M2-5）**：PG-16「独立页 + 首页入口」覆盖 M1 的「生活方式暂未开放 + 入口统一进对话」旧口径。PRD 与 M1 验收文档的同步不改在本分支，留痕 **M2-5**（工程门禁与冻结评审）。

## 2. 13 个 FR-LIFE 逐条映射

| FR | 页面事实（代码行为） | 代码证据 | 测试 / 证据 | 覆盖 |
|---|---|---|---|---|
| FR-LIFE-01 可干预因素清单与主攻 | 六类因素固定顺序；每类可选「不考虑 / 有 3 晚以上记录（自述）/ 记录不足 3 晚 / 设备无法记录 / 本季度不主动提」；保存后展示主攻、观察、选择理由、其他因素说明；多候选无已确认 `rank` 时展示「排序待确认」，页面不自行挑主攻；因素「记录情况」用 `details` + `role="radiogroup"`，不用原生 `select` | `src/app/lifestyle/page.tsx#L243-L259`；`src/components/LifestylePanel.tsx#L313-L460`；`src/lib/lifestyle/view.ts#L87-L152` | `tests/ui/fe-07-lifestyle.test.ts`（因素/排序/无 select）；`screenshots/390-02-factors-saved.png` | ✅ 页面主链路；排序权重取值仍待医学确认（D-10） |
| FR-LIFE-02 个性化周计划 | 按当前选择生成本周计划；周计划幂等；暂停/恢复/完成/结束；无主攻时生成「只观察、0 微任务」的计划；最多 3 件微任务；计划内容变更必须填写原因 | `src/app/lifestyle/page.tsx#L261-L300`；`src/components/LifestylePanel.tsx#L475-L951` | `tests/ui/fe-07-lifestyle.test.ts`（周计划、只观察、暂停/完成/ended）；`390-03-plan-generated.png`、`390-17-ended-readonly.png` | ⚠️ 部分：只生成本周（`weekStart` 为本周一），**下一周新建/跨周衔接未做**；「个性化」依据仅因素自述 + BE-07 规则，不读取设备因素信号 |
| FR-LIFE-03 微任务库与能力分级 | 每个因素可展开「可选微任务（按难度）」：难度 1–3、动作、预计分钟、时间锚点、所需物品；计划内可改难度；锁定任务标识「已锁定 / 跨版本带入」 | `src/components/LifestylePanel.tsx#L352-L460`、`#L560-L590`、`#L800-L846` | `tests/ui/fe-07-lifestyle.test.ts`（库展开、锁定）；`390-04-task-locked.png` | ✅ |
| FR-LIFE-04 打卡与即时反馈 | 「做到了 / 没做到 / 换了个做法」三态同层（`checkinButtons()` 单一来源）；同任务同日可更正；反馈原样来自 BE-07（≤2 句），不做二次评价 | `src/app/lifestyle/page.tsx#L327-L339`；`src/components/LifestylePanel.tsx#L620-L660`；`src/lib/lifestyle/view.ts#L562-L575` | `tests/ui/fe-07-lifestyle.test.ts`（三态、今日记录、反馈）；`390-05-checkin-done.png` | ✅ 主链路；打卡备注输入未提供（接口支持 `note`） |
| FR-LIFE-05 提示时机与打扰控制 | 只显示应用内提示；说明「每天最多 1 条 + 计入每日非安全类 2 条」；展示当日剩余额度（缺失显示「暂无数据」）；对 `lifestyle_daily_cap` / `quiet_hours` / `plan_ended` 等给中文原因；不声称已推送（见下条） | `src/app/lifestyle/page.tsx#L360-L368`；`src/components/LifestylePanel.tsx#L1050-L1102`；`src/lib/lifestyle/view.ts#L601-L606` | `tests/ui/fe-07-lifestyle.test.ts`（提示 3 例、固定 `not_configured`）；`390-06-tip-delivered.png`、`390-07-tip-daily-cap.png` | ⚠️ 部分：**真实推送通道未接入**，说明恒为「推送通道：`not_configured`（未接入，不能当作外部推送）」；无强度/静默时段的用户配置入口（沿用 BE-08 全局配额）；提示非定时调度，需页面点「现在生成一条提示」 |
| FR-LIFE-06 连续中断与挫败保护 | `engagement.promptKind` 存在且 `acknowledged === false` 时展示低压卡；两种询问共用一套确认逻辑：①断签询问「暂停一周 / 换个更小的任务 / 这次先不做」三项平级；②暂停到期只显示**一次**恢复询问「恢复计划 / 再暂停一周」。选「这次先不做」→ `POST /plans {action:'ack', kind:'interruption_skip'}`，返回 `acknowledged:true、copy:null、options:[]`，**本 revision 不再询问**；「暂停一周」写 `status=paused`；暂停到期询问确认后（`kind:'pause_resume'`）同样不再重复。不加历史完成率对比、不出现指责词；确认失败留在页面可重试 | `src/app/lifestyle/page.tsx#L450-L497`；`src/components/LifestylePanel.tsx#L208-L214`、`#L281-L311`；`src/lib/lifestyle/view.ts#L267-L285` | `tests/ui/fe-07-lifestyle.test.ts`（三选项平级、无完成率、断签确认、期末恢复询问、ack 落库、固定 `not_configured`）；`390-13..16-*.png`；`fixtures.interruptionAck/Acked`、`pauseResumeAck/Acked` | ✅ 页面 + 留痕：低意愿以 ack 记录落库（不改变计划内容），「只做一次 / 暂停一周 / 期末恢复询问」三项均实现 |
| FR-LIFE-07 饮酒与镇静类药物 | 因素可选、可观察，只给「戴机与记录」行为任务；边界写明「不判断药物品类、剂量或能否服用，涉及药物引导至医生/药师」；默认不采集药物信息 | `src/lib/lifestyle/library.ts`；`src/components/LifestylePanel.tsx#L352-L460` | `tests/ui/fe-07-lifestyle.test.ts`（六因素与边界）；`390-02-factors-saved.png` | ⚠️ 部分：无独立「主动提及」记录入口；页面不采集药物明细（符合默认不采集） |
| FR-LIFE-08 体位（侧卧）干预 | 体位因素可选「记录不足 / 设备无法记录」；只生成体位辅助行为任务；边界写明肩颈疼痛、反流或术后限制时不生成、不替代治疗参数 | `src/lib/lifestyle/library.ts`；`src/components/LifestylePanel.tsx#L352-L460` | `tests/ui/fe-07-lifestyle.test.ts`；`390-03-plan-generated.png`（体位任务） | ⚠️ 部分：**设备分段体位数据未接入**，`evidenceNights` 只能来自自述；体位效果只在归因区按趋势展示 |
| FR-LIFE-09 体重管理轻干预 | 体重因素可选；只给行为层微任务；另有「体重记录」块：测量日 + 体重 + 来源（手动录入 / 设备同步）→ `POST /weights`；展示最近 28 天序列，`manual` / `wearable` 分开标注；缺失体重显示「暂无数据」，**不写 0、不补点、不前向填充**；日期须为 `YYYY-MM-DD` 且不晚于今天，数值须 >0 | `src/app/lifestyle/page.tsx#L121-L124`、`#L391-L420`；`src/components/LifestylePanel.tsx#L953-L1048`；`src/lib/lifestyle/view.ts#L286-L292`、`#L517-L528` | `tests/ui/fe-07-lifestyle.test.ts`（体重录入、来源、缺失、校验）；`390-10-weight-series.png`；`fixtures.weightManual/weightWearableMissing/weightsRead` | ✅ 手动 72.4 kg 与设备同步缺失（null）在页面分开显示；不做图表与跨用户比较（按 PRD） |
| FR-LIFE-10 鼻塞与过敏管理 | 因素可选；只给环境/护理类任务；边界写明「不推荐具体药物或鼻喷剂，警示症状转就医」 | `src/lib/lifestyle/library.ts`；`src/components/LifestylePanel.tsx#L352-L460` | `tests/ui/fe-07-lifestyle.test.ts` | ⚠️ 部分：警示症状的交互分流由 guard/BE-07 承接，页面仅展示边界文案 |
| FR-LIFE-11 作息与运动节律 | 「作息规律」「运动时段」两类因素可选；只给作息/光照/时段记录任务；夜班/轮班只给固定作息块方案 | `src/lib/lifestyle/library.ts`；`src/components/LifestylePanel.tsx#L352-L460` | `tests/ui/fe-07-lifestyle.test.ts`；`390-02-factors-saved.png` | ⚠️ 部分：**无设备睡眠时段/运动数据接入**，只能自述；夜班/轮班只有边界文案与固定作息块任务，无轮班专用排程 |
| FR-LIFE-12 成功率驱动的动态调整 | 展示本周完成率与真实计数；内容变更必须填写「为什么这样调整」；可改 1–3 级难度；`adjust` 后 revision 递增、旧任务 retired、锁定任务跨版本带入；「版本恢复」可选第 N 版 → `POST /plans {action:'restore', weekStart, targetRevision}`，服务端写成**新 revision**（1→2→3）并带入锁定任务；恢复失败（如 revision 不存在）给「可重试，当前计划未改变」且 `role="alert"`；`ended` 冻结：不渲染调整/恢复/打卡入口 | `src/app/lifestyle/page.tsx#L284-L300`、`#L422-L448`；`src/components/LifestylePanel.tsx#L800-L899`；`src/lib/lifestyle/view.ts#L530-L533` | `tests/ui/fe-07-lifestyle.test.ts`（调整、锁定、恢复、ended）；`390-04-task-locked.png`、`390-11-plan-adjusted.png`、`390-12-restore-previous.png`、`390-17-ended-readonly.png`；`fixtures.planAdjust/planRestore/planRestoredRead/restoreInvalid` | ✅ 已覆盖：恢复上一版为真实接口（`revision=3`、`lockedTaskKeys=['position-l1']`），不再依赖人工改难度 |
| FR-LIFE-13 干预效果归因与数据联动 | 展示执行段、中间指标、结果指标、样本晚数、可比性、混杂因素、结论与版本；固定非因果；样本不足只展示趋势，**不得出现「观察到变化」**；可一键记录本期趋势（`sampleNights:null` → `insufficient_sample`） | `src/app/lifestyle/page.tsx#L370-L389`；`src/components/LifestylePanel.tsx#L1105-L1253`；`src/lib/lifestyle/view.ts#L404-L447` | `tests/ui/fe-07-lifestyle.test.ts`（趋势/观察到/未观察到/缺失）；`tests/lifestyle/fe-07-view.test.ts`；`390-08-attribution-trend.png`、`390-09-attribution-observed-fixture.png` | ⚠️ 部分：**中间/结果指标不由此页计算**，来自 BE-07 或人工三段对照；「观察到变化」场景是夹具，非设备实测；仅展示最近 5 条 |
| FR-LIFE-14 阶段复盘（P2） | 仅当接口返回 `nextAction` 时展示；不生成复盘卡、不做阶段迭代 | `src/components/LifestylePanel.tsx#L1235-L1250` | 同上；`missingFields` 如实列出「阶段复盘」缺失 | — P2 不在本次范围 |

**FR-LIFE-12 补充：** 页面不自行计算完成率阈值，`adjustmentReason`（如「上周完成率低于 30%…」）来自 BE-07 落库；
页面只负责展示与提交「为什么变」，不重算 downgrade/upgrade。恢复只提交 `weekStart` + `targetRevision`，
可恢复版本从 `plans[].revisions` 推导（`restoreRevisions()` 过滤掉当前 revision），不在前端伪造历史。

**FR-LIFE-13 补充：** BE-07 的 `causalLabel` 对所有结论都返回「观察到变化，不构成因果结论」；
为满足「样本不足只展示趋势」「未观察到变化 + 非因果」，`src/lib/lifestyle/view.ts#L404-L447` 按 conclusion 覆盖展示文案，
不修改接口返回与落库。该 BE 侧文案不一致列入 §6-2。

## 3. AC-20a 逐项映射

| # | 验收点 | 代码事实 | 证据 | 结果 |
|---|---|---|---|---|
| 1 | 390 宽不横向溢出 | 容器 `mx-auto flex min-h-dvh w-full min-w-0 max-w-md flex-col gap-4 px-4`；卡片/行 `flex-wrap`、`break-words`、`min-w-0` | `evidence/browser-390.json`：19 个场景逐项 `scrollWidth=clientWidth=390` | ✅ |
| 2 | 320 宽不横向溢出 | 同上；无固定 px 宽、无 `whitespace-nowrap` / `truncate` | `evidence/browser-320.json`：19 个场景逐项 `320/320` | ✅ |
| 3 | 320 + 1.5 倍字号不横向溢出 | 字号用相对单位；根字号 24px；标题、状态标签上下堆叠；因素「记录情况」由原生 `select` 改为 `details` + 全宽可换行按钮（不再截断） | `evidence/browser-320-font150.json`：19 个场景 `320/320`、`rootFontSize=24px` | ✅ |
| 4 | 触控 ≥44pt | 按钮/链接/输入/`summary` 统一 `min-h-touch`；短标签按钮补 `px-3`；因素选项、难度、恢复版本、体重来源均为全宽或换行按钮 | 三个 viewport 的全部 19 个场景各测一次可点元素尺寸，`tinyTargets` 均为 `[]`；`tests/ui/fe-07-lifestyle.test.ts` 调 `checkA11y()`；`npm run acceptance` AC-20a ✅ | ✅ |
| 5 | active 与 focus-visible 到位 | 所有按钮/`summary` 120ms 底色按压态（`transition-colors active:bg-surface-2`）；焦点环用全局 `:focus-visible`（2px brand-700 + 2px offset），未写 `outline-none` | `tests/ui/e1-interaction.test.ts` 全站扫描通过（含 `summary`）；`src/app/globals.css#L101-L105` | ✅ |
| 6 | 文档级无障碍 | 每个 section 有 `aria-labelledby`；状态提示 `aria-live="polite"`；三态按钮与单选项 `aria-pressed` / `role="radio"` + `aria-checked`；`details/summary` 原生可键盘操作 | `tests/ui/fe-07-lifestyle.test.ts`；`npm run acceptance` AC-20a ✅ | ✅ |

**逐场景测量：** 每个场景都单独记录 `scrollWidth` / `clientWidth` / 溢出元素列表与全部可点元素尺寸，
不是只测首屏。19 场景 × 2 项（无溢出 + 触控 ≥44）= 38 项，加 23 项场景/数据断言 = **61 项/视口**，三视口各 61/61 通过。

## 4. 明确未覆盖 / 部分覆盖

| 事项 | 原因 | 页面当前行为 |
|---|---|---|
| FR-LIFE-02 下一周计划新建 | BE-07 只服务本周 `weekStart`，跨周新建未定义 | `ended`/`completed` 提示「需要继续时请另起一周计划（本页暂不新建）」 |
| FR-LIFE-05 真实推送通道 | 未接入推送与回执（BE-07 P2-11） | 文案恒为「推送通道：`not_configured`（未接入，不能当作外部推送）」；不声称已推送 |
| FR-LIFE-05 强度/静默时段配置 | 属 BE-08 全局配额 | 只展示当日剩余额度与抑制原因 |
| FR-LIFE-06 低意愿对计划的影响 | PRD 要求「只做一次」，不强制改计划 | ack 留痕后本 revision 不再询问，计划内容不变 |
| FR-LIFE-07 药物主动提及记录 | BE-07 无药物明细字段；PRD 要求默认不采集 | 只让用户选择因素与行为任务，页面不采集药名/剂量 |
| FR-LIFE-08 设备分段体位数据 | 无设备侧因素信号接口 | 因素选择标「自述」，不把自述写成设备结论 |
| FR-LIFE-10 警示症状交互分流 | 属 guard/BE-07 安全前置 | 只在因素边界展示「警示症状转就医」 |
| FR-LIFE-11 睡眠时段/运动数据与轮班排程 | 无设备侧作息数据；轮班专用流程未定义 | 只给固定作息块与时段记录任务 |
| FR-LIFE-13 指标计算与设备联动 | 指标由 BE-07 或人工三段对照提供 | 页面只映射，不重算；「观察到变化」只在夹具场景出现，并标「不代表疗效」 |
| FR-LIFE-14 阶段复盘 | P2，不在 13 条内 | 不生成复盘卡；`review` 缺失如实列入「暂无数据字段」 |
| 打卡备注 | 页面未提供备注输入 | 三态与反馈可走通；备注字段留给后续迭代 |

## 5. 证据清单与复现

### 5.1 真实浏览器

三个 viewport 各 19 张截图、61/61 项断言通过，共 57 张：

| 编号 | 场景 | 数据来源 |
|---|---|---|
| 01-empty | 空态：无因素/计划/归因/体重，显式「暂无数据」与入口 | 真实接口（fresh PGlite） |
| 02-factors-saved | 选体重（自述 3 晚以上）+ 体位（不足）→ 保存，主攻/观察出现 | 真实 `POST /factors` |
| 03-plan-generated | 生成本周计划，2 件微任务（上限 3）、锁定/难度/锚点可见 | 真实 `POST /plans` |
| 04-task-locked | 锁定微任务 → 展示「已锁定 / 跨版本带入」 | 真实 `PATCH /tasks` |
| 05-checkin-done | 给任务「做到了」，显示今日记录与服务端反馈 | 真实 `POST /checkins` |
| 06-tip-delivered | 体重任务到点未打卡 → 应用内提示下发，剩余 1 条 | 真实 `POST /tips` |
| 07-tip-daily-cap | 同日第二次 → `lifestyle_daily_cap`，不重复下发 | 真实 `POST /tips` |
| 08-attribution-trend | 真实执行段 + 样本缺失 → 「样本不足，只展示趋势；不构成因果结论」 | 真实 `POST /attributions` |
| 09-attribution-observed-fixture | 「观察到变化 + 非因果」展示；样本 4 晚、AHI 3.2 | **人工三段对照夹具**（真实 `POST /attributions` 写入，非设备实测） |
| 10-weight-series | 手动 72.4 kg 与设备同步缺失分开显示，缺失「暂无数据」 | 真实 `POST /weights` ×2 + `GET /weights` |
| 11-plan-adjusted | 改难度 + 写原因 → revision 递增，锁定任务仍在 | 真实 `POST /plans action=adjust` |
| 12-restore-previous | 恢复上一版 → 新 revision（3），锁定任务跨版本带入 | 真实 `POST /plans action=restore` |
| 13-interruption-prompt | 断签询问：只做一次 / 暂停一周 / 换个更小的任务，三项平级 | 真实 `GET /checkins`（`promptKind=interruption`） |
| 14-interruption-acked | 选「这次先不做」→ `interruption_skip` 落库，本 revision 不再询问 | 真实 `POST /plans action=ack` |
| 15-pause-resume-prompt | 暂停到期恢复询问：只问一次，恢复计划 / 再暂停一周 | 真实 `GET /checkins`（`promptKind=pause_resume`） |
| 16-pause-resume-acked | 确认继续暂停 → `pause_resume` 落库，本 revision 不再重复 | 真实 `POST /plans action=ack` |
| 17-ended-readonly | ended 只读：内容/任务/打卡冻结，不渲染打卡、调整与恢复入口 | 真实 `POST /plans status=ended` |
| 18-error-degraded | 阻断 `/api/lifestyle/*` 的真实网络失败 → 降级 + 重试，不显示半截结论 | **CDP 网络阻断**（真实网络失败，不替换响应体） |
| 19-error-recovered | 解除阻断后点「重试」→ 恢复读取，ended 计划仍只读 | 真实接口 |

`evidence/browser-{390,320,320-font150}.json` 逐场景记录：URL、视口、根字号、`scrollWidth`/`clientWidth`、
溢出元素、可点元素实际尺寸、DOM 文本、接口快照。控制台仅 favicon 404，无页面异常；最终正文断言无 `undefined` / `NaN`。

### 5.2 夹具与生成脚本

| 文件 | 作用 |
|---|---|
| `docs/m2/fe-07/build-fixtures.ts` | 用**真实路由** + 独立 PGlite 生成：因素、计划、锁定、调整、恢复、体重、打卡、提示（下发/上限）、归因（趋势/观察到）、断签与暂停询问（询问/确认/确认后）、ended 冻结、错误体 |
| `docs/m2/fe-07/fixtures.json` | 已入库接口响应，见下表 |
| `docs/m2/fe-07/capture-browser.mjs` | 重拍 57 张并写 `evidence/browser-*.json`；逐场景校验无溢出、触控 ≥44、无 `undefined`、提示未下发原因、ended 无打卡按钮、`not_configured` 固定 |
| `docs/m2/fe-07/screenshots/` | `390-*`、`320-*`、`320-font150-*` 各 19 张 |

**夹具自洽核对：**

| 数值 | 夹具 | 浏览器证据 |
|---|---|---|
| 周计划任务数 | `planRead.view.plan.taskCount=2` | 03 快照 `taskCount=2`，正文「本周共 2 件微任务（上限 3 件）」 |
| 锁定任务 | `lockTask.task.locked=true`（`position-l1`） | 04 正文「已锁定」「调整计划时会跨版本带入」 |
| 提示后剩余额度 | `tip.body.quota.remaining=1` | 06 正文「今日非安全类提醒还剩：1 条（已含本条）」 |
| 同日第二次提示 | `tipAgain.suppressReason=lifestyle_daily_cap` | 07 正文「本次未下发（今天已有生活方式提示）」 |
| 调整后版本 | `planAdjust.plan.revision=2`、`abilityLevel=2`、`taskCount=3` | 11 正文 revision 2、难度 2，锁定任务仍标「已锁定」 |
| 恢复上一版 | `planRestore.plan.revision=3`、`planRestoredRead.view.plan.revision=3`、`lockedTaskKeys=['position-l1']` | 12 正文「第 3 版」「恢复上一版」成功，锁定任务仍在 |
| 恢复非法版本 | `restoreInvalid` → 400「revision 不存在：99（当前 revision 为 3）」 | 页面显示「可重试，当前计划未改变」 |
| 体重 | `weightManual.record={2026-12-21, 72.4, manual}`；`weightWearableMissing.record={2026-12-20, null, wearable}`；`weightsRead.series` 两条 | 10 正文「72.4 kg / 手动录入」与「暂无数据 / 设备同步」，无 0 |
| 断签确认 | `interruptionEngagement.ackKey='1|3|interruption_skip'`；`interruptionAck.action=inserted`；`interruptionAcked.acknowledged=true、copy=null、options=[]` | 13 三选项平级；14 刷新后询问卡消失 |
| 暂停到期确认 | `pauseResumeAck.kind='pause_resume'`；`pauseResumeAcked.acknowledged=true、copy=null` | 15 只问一次；16 确认后不再重复 |
| 趋势归因 | `attributionTrend.sampleNights=null`、`conclusion=insufficient_sample` | 08 正文「样本晚数：暂无数据」「样本不足，只展示趋势」 |
| 观察到变化夹具 | `sampleNights=4`、`resultMetrics.ahi=3.2`、`conclusion=observed` | 09 正文「样本晚数：4 晚」「AHI：3.2」 |
| ended 冻结 | `endedAdjust.status=409`、`endedCheckin.status=409`、`endedTaskPatch.status=409`、`endedResume` 400 | 第 17、19 场景均无打卡/调整/恢复入口 |
| 0 晚校验 | `zeroNights.status=400` | 页面不产生 0 晚入参（缺失为 null） |

**照实披露：** 本页全部数据来自真实 `/api/lifestyle/*`；唯一的人工输入是 09 的三段对照夹具（用于验证「观察到变化 + 非因果」可正确展示，不代表任何真实疗效）。
18 是 CDP 阻断真实网络造成的失败，不是手写响应体；不做任何「mock 成功响应」的替换。

### 5.3 复现命令

```bash
# 夹具（独立临时库；ack 不接收 at，用 APP_NOW 固定服务端当前时间）
rm -rf /tmp/fe07-fixtures-db
TZ=Asia/Shanghai APP_NOW=2026-12-28T19:30:00+08:00 PGLITE_DIR=/tmp/fe07-fixtures-db \
  ./node_modules/.bin/tsx docs/m2/fe-07/build-fixtures.ts

# 证据（每个 viewport 一个 fresh DB + 端口 + APP_NOW；示例 390）
rm -rf /tmp/fe07-db-390
TZ=Asia/Shanghai APP_NOW=2026-12-28T19:30:00+08:00 PGLITE_DIR=/tmp/fe07-db-390 \
  ./node_modules/.bin/next start -p 3101
FE07_BASE=http://127.0.0.1:3101 FE07_LABEL=390 FE07_WIDTH=390 FE07_FONT=100 FE07_CDP_PORT=9447 \
  node docs/m2/fe-07/capture-browser.mjs

# 门禁（Linux 需覆盖 .npmrc 的 Windows script-shell）
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run verify:pg --script-shell=/bin/bash
```

## 6. 待确认项

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | PG-16 覆盖 M1「生活方式暂未开放 / 统一进对话」旧口径 | 已按 PG-16 打开首页入口与能力清单，并同步 M1 断言；PRD/M1 文档同步留痕 M2-5 | 产品 + 团队助理（PD-02），M2-5 汇总 |
| 2 | BE-07 的 `causalLabel` 固定为「观察到变化，不构成因果结论」，对 `insufficient_sample` 也如此 | FE 按 conclusion 覆盖展示（样本不足不出现「观察到变化」）；建议 BE-07 在源头按结论返回 | BE-07 / 医学顾问 |
| 3 | 因素「3 晚以上」的证据来源 | 页面只能让用户自述，并显式标「自述 / 不读取设备数据」；若有设备侧信号接口应替换为真实 `evidenceNights` | 产品 + 数据 |
| 4 | 提示被抑制时配额为 `null` | 页面显示「今日非安全类提醒还剩：暂无数据」，不推算 0；是否让 BE-07 在抑制响应里也回配额，待确认 | BE-07 / 产品 |
| 5 | completed 计划是否允许补打卡 | 页面将 completed 视为只读（可回看、不再新增），BE-07 未禁止；如需允许补记需确认 | 产品 |
| 6 | `?at=` 证据模式是否保留到正式环境 | 仅用于复核/截图，不影响无参数时的真实时间；正式上线建议隐藏或加环境开关 | 产品 + 工程 |
| 7 | 体重是否需要趋势图/目标值 | 本轮按 PRD 只做记录与序列，不做图表、不做目标与跨用户比较 | 产品 / 医学 |

## 7. 门禁结果

| 命令 | 结果 |
|---|---|
| `npm test --script-shell=/bin/bash` | ✅ 181 个测试文件 / 2645 个用例全部通过 |
| `npm run typecheck --script-shell=/bin/bash` | ✅ 通过（`tsc --noEmit`，严格模式 + `noUncheckedIndexedAccess`） |
| `npm run acceptance --script-shell=/bin/bash` | ✅ P0 门禁通过；AC-16~AC-28 可执行项通过率 1；AC-20a ✅（触控 ≥44pt、320 + 1.5 倍字号） |
| `npm run build --script-shell=/bin/bash` | ✅ 通过；`/lifestyle` 14.7 kB / 126 kB First Load JS；七个 `/api/lifestyle/*` 路由均在路由表 |
| `npm run verify:pg --script-shell=/bin/bash` | ✅ 28/28 通过（含 BE-07 计划 ≤3 / locked 带入 / 恢复版本 / 三态打卡 / 提示每日 ≤1 / 体重幂等 / 断签确认留痕 / 归因 `not_causal`） |
| `node docs/m2/fe-07/capture-browser.mjs` × 3 | ✅ 390 / 320 / 320-font150 各 61/61 项断言、各 19 张截图（无溢出、触控 ≥44、无 `undefined`） |
