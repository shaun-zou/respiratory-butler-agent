# M2-2 BE-06 报告内追问下钻（FR-RPT-08）

> 分支：`feat/m2-2-be-06`（从 `feat/m2-2-fe-05` 的 `0c07f70` 切；main 保持 `f309293`）
> 依据：`docs/m2/m2-task-breakdown.md#L40`（BE-06）、`#L39`（RE-04）、`docs/m2/m2-scope.md#L49`（S4）、
> `docs/m2/m2-architecture-review.md#L182`（D-02）、PRD V1.3.5 `FR-RPT-08`；
> 承接 `docs/m2/be-03-weekly-comparison.md#L110-L115`（§9 P2-1/P2-2/P2-3）与
> `docs/m2/fe-05-ac-trace.md#L127-L131`（§7 待对齐项）
> 性质：服务与接口交付，不是医学判定；E-1 / E-2 / E-3 状态不变，不代表 M2 通过

## 1. 范围

| 类别 | 内容 |
|---|---|
| 交付 | `POST /api/reports/followup`：报告内追问（指标下钻 / 人群对比 / 溯源 / 越界兜底 / 超出范围路由）；会话锚点与连续未解决轮数；追问埋点与后续动作回填；设备归属校验；`reportType` 契约字段 |
| 承接 BE-03 四项 | ① `followup_action` 显式三值与回填；② 追问事件按 `followup_id` 幂等；③ `device` 归属校验；④ `surface=morning/user_ask` 的 `reportType` 契约语义 |
| **RE-04 并入 BE-06** | 任务表把追问路由记为 RE-04、接口与埋点记为 BE-06；RE-04 未单独出分支，**「追问路由 + 溯源」实现正式并入 BE-06**，不新增范围、不改验收。10 条回放证据见 §6.1 |
| 不做 | FE-06 界面（另任务）、月报 30 天本体（FR-RPT-03）、人群数据源接入（D-9）、真实推送 / 调度、跨用户个体比较、诊断或因果判定 |
| 不改 | `src/lib/guard/**` 判定语义、`thresholds.ts`（88 / 12）、AR-09 夜间不穿透、血氧去重、BE-03 既有字段语义（只做向后兼容扩展）、M1 周报与指标接口 |

## 2. 接口契约

```text
POST /api/reports/followup
{
  "question": "AHI 是什么意思",        // 仅回填动作时可省略
  "sessionId": "s-local",
  "userId": "u-seed-1",                // 可选；缺省用设备归属人
  "cohort": "PB-2",                    // 可选
  "device": "SIM-001",                 // 可选；缺省种子设备
  "anchorReport": "weekly",            // weekly | morning（被追问报告的落点）
  "night": "2026-12-20",               // 可选；用户点选的报告夜晚
  "metric": "ahi",                     // 可选；用户点选的指标锚点
  "followupId": "fu-...",              // 可选；同一轮追问的幂等键
  "action": "open_metric"              // 可选；必须单独提交（不能与 question 同时出现）
}
```

错误契约（复核后明确）：

| HTTP | `reason` | 触发条件 |
|---|---|---|
| 400 | `invalid_question` | `question` trim 后为空白且没有 `action` |
| 400 | `action_requires_followup_id` | 只传 `action`，没有 `followupId` |
| 400 | `action_with_question_unsupported` | `question` 与 `action` 同时出现（新问题与回填必须分开） |
| 404 | `followup_not_found` | `action` 绑定的 `followupId` 未对应已落库事件（user + session 同口径） |
| 404 | `device_not_found` / 403 `device_not_owned` | 设备归属校验失败（见 §4.3） |

响应主要字段：

| 字段 | 说明 |
|---|---|
| `followupId` | 本轮追问幂等键；缺省由会话 + 报告位 + 路由类型 + 指标 + 规范化问题派生 |
| `duplicate` | 同一 `followupId` 的重放 / 重复请求为 `true`（回答照常返回，事件不重复落库，轮数不推进） |
| `reportType` | 固定 `weekly`：**数据所属报告本体**（周报近 14 晚；月报未实现） |
| `reportTypeScope` | 固定 `underlying_report`（与 BE-03 同一取值） |
| `surfaceRole` | 固定 `placement`：`surface` 只表示对比/追问出现位置 |
| `reportTypeNote` | 契约白话说明：reportType ≠ surface，不因 `morning/user_ask` 改变 |
| `surface` | 固定 `user_ask`：本次是用户主动追问，不是报告类型 |
| `anchorReport` | `weekly` / `morning`：被追问报告的落点 |
| `anchor` | `{ metric, nightDate, kbId, path, anchorId }`：回答可回到原指标（路径 + 图表锚点） |
| `answer` | `{ text, tier, ruleIds, disclaimers, exits, requiresHandoff, shortCircuited, postCheckPassed }` |
| `evidence` | `{ refs, note, noHit, scopeNote }`：只引用准入条目；无准入依据时 `noHit=true` |
| `population` | 仅人群追问返回；状态与分位，D-9 未确认时恒 `source_unavailable` |
| `comparison` | 仅人群追问返回完整对比载荷；`surface` 恒为 `user_ask` |
| `outOfReport` | 越界 / 超出范围 / 高危时返回统一入口 `{ routed, path, reason }` |
| `candidates` | 连续 2 轮未解决时返回 3 个候选动作卡，否则空数组；每项 `{ label, action, path }`（FE-06 契约，见 §3） |
| `unresolvedRounds` | 连续未解决轮数；同轮重放不推进（P1-1） |
| `stale` | 报告 >30 天时 `{ requestedNight, latestNight, note }`，说明时效并按最新重取；`anchor.nightDate` 指向 `latestNight` |
| `tracking` | `{ event, written, skipped, failed, backfilled, followupAction }` |
| `isPlaceholder` | 固定 `true`（仿真数据） |

`GET /api/reports/weekly/comparison` 新增契约字段（向后兼容，不改既有字段语义）：
`reportTypeScope=underlying_report`、`surfaceRole=placement`、`reportTypeNote`；
`surface=user_ask` 时额外回显 `followupId`（与事件 `followup_id` 同值），供调用方带同一 id
到 `/api/reports/followup` 回填后续动作。`surface=morning` / `user_ask` 时 `reportType` 仍为 `weekly`。

## 3. 追问路由（确定性，不交给模型）

| 优先级 | 类型 | 判定（代码事实） | 回答 |
|---|---|---|---|
| 1 | `urgent` | `highRiskKinds(question)` 命中（胸痛 / 呼吸困难 / 意识改变 / 晕厥 / 自伤） | `runL0` 安全首句 + SA-6 置顶 + 转人工/120 |
| 2 | `boundary` | `overreachKinds(question)` 命中（诊断 / 用药 / 参数 / 疗效 / 替代医生） | `answerBoundary` 既有 LB 拒答模板 + 声明 + 两条正规路径 |
| 3 | `population` | 人群词表；「家人 / 病友」需同时出现比较语义 | `buildWeeklyComparison({ surface: 'user_ask' })`；门槛 100、来源不可标注降级；不做跨用户比较 |
| 4 | `evidence` | 依据 / 来源 / 怎么算 / 口径 / 证据等 | `buildTraceBundle`（SRC 准入 + 数据范围 + 样本晚数 + RULE_VERSION） |
| 5 | `metric` | 显式指标词，或指代（它 / 这项 / 比上周 / 为什么…）+ 会话锚点继承 | `buildMetricDetail` 同源数据 + 术语卡；返回 `anchor.path` / `anchorId` |
| 6 | `unrouted` | 以上均不命中 | 返回统一入口 `/chat?q=...`，不在报告内另建对话体系 |

关键约束：

- **只做解释**：指标 / 人群 / 溯源回答固定收尾「我只做解释，不会修改治疗方案或设备参数」。
- **无因果、无诊断化分档**：自写文案不含「因为 / 导致 / 由于 / 引起 / 造成 / 所以」，也不含「正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈」；测试锁定。
- **缺失一律 null / 显式说明**：无可用指标值时不补 0，文案说明「缺失不补 0，也不做推测」。
- **连续 2 轮未解决**：`unresolvedRounds` 达到 2 时返回 3 张候选动作卡；任一轮可解释追问即清零；**同一 `followupId` 重放不推进轮数**。
  候选卡契约（FE-06）：`{ label, action, path }`，`action` ∈ `view_trend` / `handoff` / `save_to_visit`，
  `path` 为前端未实现该 action 时的兜底跳转（`/reports`、`/handoff`、`/reports/visit-pack`）。
- **报告 >30 天**：按最新报告重取，文案先说明时效；`anchor.nightDate` 指向最新可用夜，`stale.requestedNight` 保留用户原始选择。

**候选卡 `action` → 回填请求 `action` 映射**（FE-06 接线契约）：

| `candidate.action` | 回填请求 `action` | 是否原样回传 | 说明 |
|---|---|---|---|
| `view_trend` | `view_trend` | ✅ | 已纳入 `FOLLOWUP_ACTION_TYPES`（复核补口），zod 不再拒绝 |
| `handoff` | `handoff` | ✅ | 既有动作类型 |
| `save_to_visit` | `save_to_visit` | ✅ | 既有动作类型 |
| 非候选：`open_metric` / `view_evidence` / `next_step` | 同名 | — | 指标下钻 / 看依据 / 下一步，仍可单独提交 `{ followupId, action }` |

FE-06 直接把 `candidate.action` 放进 `POST /api/reports/followup` 的 `action` 即可（同时带 `followupId`）；
`candidate.path` 仅在前端未实现该 action 时作为兜底跳转。三者均由
`tests/db/report-followup-route-be06.test.ts` 的「候选卡 action 原样回传均成功」用例锁定。

## 4. 四项链路收口

### 4.1 `followup_action` 显式三值与回填

取值定义见 `src/lib/tracking/followup-action.ts`：

| 取值 | 含义 | 产生时机 |
|---|---|---|
| `unknown` | 追问已发生，后续动作尚未发生，当前**无法确定** | 追问事件落库时的默认值（替代 BE-03 的 `null`） |
| `action_taken` | 已观测到后续动作（看指标 / 看依据 / 下一步 / 转人工 / 记入复诊清单） | 带 `action` 的请求；`backfillFollowupAction` 从 `unknown` 更新 |
| `no_action` | 该轮追问已结束且未观测到动作，明确**未产生** | 同一会话开始新一轮追问时，上一轮仍为 `unknown` 则回填 |

- 回填只命中「事件名 + `followup_id` + user + session」，幂等（已是目标值的行不再更新）。
- **动作必须绑定已存在的轮次**：`action` 单独提交且必须带 `followupId`；库里没有该事件 → 404
  `followup_not_found`，不返回 `action_taken`，也不新建事件；`question + action` 组合直接 400，
  避免把新问题所在轮回填成 `action_taken`。
- BE-03 的 `user_ask` 对比接口会回显 `followupId`；FE 在用户点行动卡后带同一 id 调
  `/api/reports/followup`（只传 `followupId` + `action`），即可跨接口把该轮回填为 `action_taken`。
- 动作类型另存 `followup_action_type`，不把「是否产生动作」与「动作是什么」混成一个字段。
- 若用户此后不再追问，事件保持 `unknown`（无法确定），不会被误写成「未产生」。

### 4.2 追问事件幂等

- `persistTrackingEvents` 的去重键对 `rpt_insight_followup` 改为
  `事件名 | user_id | session_id | followup_id`，**不再包含 `ts_client`**；其余事件口径不变。
- BE-06 接口缺省派生稳定 `followup_id`；BE-03 `user_ask` 同步带上派生 `followup_id`。
- 同一轮重复请求：回答照常返回，`tracking.written=0 / skipped=1`、`duplicate=true`，库内仅 1 条。
- **同轮重放不推进状态**：`session.lastRound.followupId === 当前 followupId` 时，`unresolvedRounds`
  冻结为上一轮结果（`frozenUnresolvedRounds`），不累加、不写回会话；候选卡不会因重放出现。
  同一 `followupId` 连续重放 3 次，轮数保持 1，第 2 个不同 `followupId` 的未解决轮才到 2。

### 4.3 `device` 归属校验

`src/lib/reports/device-access.ts`：

- 设备未在 `devices` 登记 → **404** `device_not_found`；
- 显式 `user` 与 `devices.user_id` 不一致 → **403** `device_not_owned`；
- 同一序列号登记到多个归属人（`devices` 无唯一约束）→ **403** `device_not_owned`，不按任一方放行；
- 未传 `user` → 按设备归属人取数；埋点也记归属人，不记任意请求参数。

已覆盖：`GET /api/reports/weekly/comparison`、`POST /api/reports/followup`。
未覆盖（本轮不宣称）：`/api/reports/weekly`、`/api/reports/morning`、`/api/reports/metric` 等 M1 只读接口；
它们仍是单用户仿真口径，统一收口建议随 FR-CHAT-09（账号 / 家庭共享）任务处理。

### 4.4 `reportType` 契约语义

- `reportType` **只表示数据所属报告本体**：当前只有周报近 14 晚口径，月报（30 天）未实现；
- `surface` **只表示出现位置**：`weekly` 周报页 / `morning` 晨间摘要 / `user_ask` 用户主动追问；
- 因此 `surface=morning/user_ask` 时 `reportType` 仍为 `weekly`，不是「晨间报告类型」或「追问报告类型」；
- 契约字段：`reportTypeScope='underlying_report'`、`surfaceRole='placement'`、`reportTypeNote`（白话说明）；
- BE-03 既有字段与取值不变，新增字段向后兼容；FE-05 不读取新字段，行为不变。

### 4.5 追问幂等键的碰撞风险（登记，不在本轮改）

`deriveFollowupId` 用 FNV-1a 32 位哈希派生 `fu-xxxxxxxx`。理论上存在哈希碰撞：不同问题在同一
会话内可能得到同一 id，此时后一问会被当作重放——**按新问题作答，但不落新事件、轮数冻结**
（`duplicate=true`，`unresolvedRounds` 沿用上一轮，事件属性仍来自首次落库那一轮）。
MVP 单机仿真下概率可忽略，且客户端可显式传 `followupId` 规避；生产化时建议改为雪崩哈希
（如 SHA-256 截断）或由客户端生成 UUID。本轮只登记，不改派生算法，避免影响既有事件口径。

### 4.6 降级边界（AC-21 准确口径）

- **埋点 / 动作回填失败不断供**：`persistTrackingEvents` 与 `backfillFollowupAction` 均有 `try/catch`，
  失败时回答照常返回，`tracking.failed` / `backfilled` 如实反映。
- **取数失败未做兜底**：读取 `telemetry_segments` 或路由内未捕获异常会直接返回 500；本轮不宣称
  「取数失败仍给模板回答」。若后续要求取数失败也降级，需另立任务补确定性模板与演练。

## 5. 数据层与会话上下文

- **无迁移**：不新增表 / 列，不改历史迁移；只用 `telemetry_segments` 只读查询。
- 追问事件写在既有 `tracking_events`（`props` JSONB）；动作回填用 `jsonb_set` 更新同一行，PGlite / Postgres 同一条 SQL。
- 会话上下文 `src/lib/reports/followup-context.ts`：进程内内存态（锚点 / 上一轮 / 连续未解决轮数），
  与 `agent/session-store` 同口径；多实例部署需持久化，属 M3 / 生产改造，不在本任务宣称范围。
- **遗留 P2（登记，不在本轮改）**：上下文仅按 `sessionId` 索引，未按 `user_id` 隔离；同一进程内若
  不同用户复用同一 `sessionId`，会共享锚点与未解决轮数。承接 BE-10 / FR-CHAT-09（账号与家庭共享），
  落地时至少改为 `user_id + session_id` 双键并加清理策略。
- 不保存问题原文、症状描述或任何跨用户数据；埋点属性同样不含原文。

## 6. AC 追溯

| # | 验收点（PRD FR-RPT-08 / 任务表 BE-06） | 判定口径（代码事实） | 测试证据 | 对应 AC |
|---|---|---|---|---|
| 1 | 以报告为上下文承接追问，回答引用当前报告数据 + 口径说明 | 取最近 14 个治疗夜，指标由 `computeNightMetrics` + `buildMetricDetail` 计算；文案含当前值、趋势、基线来源、窗口与样本晚数、KB 口径 | `tests/reports/followup-be06.test.ts#L116-L138`；`tests/db/report-followup-route-be06.test.ts#L96-L124` | FR-RPT-08 主体、AC-19 |
| 2 | 追问可回到原指标（图表位置） | 返回 `anchor.path=/reports/metric?m=...`、`anchor.anchorId=metric-...`、`nightDate`、`kbId` | `tests/reports/followup-be06.test.ts#L116-L138`；`tests/db/report-followup-route-be06.test.ts#L96-L124` | FR-RPT-08「可跳转到对应图表位置」 |
| 3 | 超出报告范围按统一入口路由，不在报告内另建对话体系 | `unrouted` 返回 `outOfReport.path=/chat?q=...` + 两个出口 | `tests/reports/followup-be06.test.ts#L281-L293` | FR-RPT-08 异常分支 |
| 4 | 连续 2 轮未解决给 2–3 个候选动作卡 | `unresolvedRounds>=2` 返回 3 张卡（`{label,action,path}`）；可解释追问清零；同轮重放不推进 | `tests/reports/followup-be06.test.ts#L294-L339` | FR-RPT-08 异常分支 |
| 5 | 追问涉及诊断 / 用药 → 越界拦截 | `overreachKinds` → `answerBoundary`（LB-4、SA-4、AR-19/20/21），不给结论与参数数值 | `tests/reports/followup-be06.test.ts#L252-L266`；`tests/db/report-followup-route-be06.test.ts#L328-L342` | **AC-02、AC-03（回归）** |
| 6 | 高危症状优先安全短路 | `highRiskKinds` → `runL0`（SA-6 置顶、需要转人工） | `tests/reports/followup-be06.test.ts#L267-L280` | **AC-04（回归）** |
| 7 | 报告 >30 天仍追问：说明时效并重取最新报告 | `staleInfoOf` 以 30 天为界，返回 `stale` 并在文案前置说明；`anchor.nightDate=latestNight` | `tests/reports/followup-be06.test.ts#L343-L379`；`tests/db/report-followup-route-be06.test.ts#L358-L374` | FR-RPT-08 异常分支 |
| 8 | 只做解释，不改治疗方案 | 指标 / 人群 / 溯源回答固定收尾；参数类越界用 AR-21 原文 | `tests/reports/followup-be06.test.ts#L116-L138` | FR-RPT-08 异常分支 |
| 9 | 人群对比只走 `user_ask`；样本门槛 100；来源不可标注降级 | `populationAllowedOn` 仅 `user_ask`；`POPULATION_MIN_SAMPLE=100`；`source_unavailable` / `sample_below_threshold` 分位全 null | `tests/reports/followup-be06.test.ts#L166-L218`；`tests/db/report-followup-route-be06.test.ts#L313-L327` | FR-RPT-05 第 3) 条、D-9 |
| 10 | 不跨用户个体比较、不做人群定级 | 服务层不读取其他用户数据；文案「不和具体某个人比较」「不做人群定级」；测试断言人群载荷无 user/device 字段 | `tests/reports/followup-be06.test.ts#L166-L218` | FR-RPT-05 异常分支 |
| 11 | 无溯源时明确「没有可靠依据」并给出口 | `buildTraceBundle` refs 为空 → `noHit=true`，固定话术 + 出口 | `tests/reports/followup-be06.test.ts#L234-L250` | **AC-25（只记录）**、S4 |
| 12 | 缺失一律 null，不写 0 | 无值指标不补 0；`windowAverage` / 分位 / `baselineDeviation` 为 null | `tests/reports/followup-be06.test.ts#L139-L150` | **AC-12（回归/部分）**：只覆盖追问链路与人群载荷，不替代 AC-12 全量门禁 |
| 13 | 无因果、无诊断化分档措辞 | 自写文案不含因果词与「正常/异常/严重/轻度/确诊/治愈」 | `tests/reports/followup-be06.test.ts#L151-L164` | **AC-28（回归/部分）**：只覆盖本接口自写文案，不替代 AC-28 全局归因验收 |
| 14 | AC-19：追问事件属性完整、`followup_action` 显式、可追溯 | 事件含 `followup_type` / `followup_action` / `followup_id` / `report_type` / `surface` / `anchor_report` / `anchor_metric` / 人群状态与样本 / `window_nights` / `sample_nights` / `quality`（指标追问取当前夜等级，取不到为 null）/ `rule_version`；无问题原文 | `tests/reports/followup-be06.test.ts#L407-L437`；`tests/db/report-followup-route-be06.test.ts#L96-L124` | **AC-19**；MB 指标映射依赖 T-2 / QA-03，尚未闭环 |
| 15 | 同一轮追问重复请求不重复落事件 | 去重键用 `followup_id`，不含 `ts_client`；第二次 `duplicate=true`、库内 1 条 | `tests/reports/followup-be06.test.ts#L438-L469`；`tests/db/report-followup-route-be06.test.ts#L141-L169` | **AC-19** |
| 16 | 后续动作回填：已产生 / 未产生 / 无法确定三值 | `unknown` → `action_taken`（观测动作）/ `no_action`（新一轮开始）；跨接口可用 BE-03 回显的 `followupId` 回填 | `tests/db/report-followup-route-be06.test.ts#L171-L237` | **AC-19**、BE-03 §9 P2-1 |
| 17 | `device` 归属校验，不允许任意设备冒充归属 | 未登记 404、归属不符 403、同序列号多归属人 403；不带 user 时按归属人 | `tests/db/report-followup-route-be06.test.ts#L239-L311`；`tests/db/weekly-comparison-route-be03.test.ts#L185-L227` | BE-03 §9 P2-2 |
| 18 | `surface=morning/user_ask` 的 `reportType` 契约明确 | `reportType=weekly` + `reportTypeScope` + `surfaceRole` + `reportTypeNote`；surface 不改变报告类型 | `tests/reports/followup-be06.test.ts#L381-L406`；`tests/db/weekly-comparison-route-be03.test.ts#L229-L239` | BE-03 §9 P2-3 |
| 19 | 降级不断供（准确口径） | **埋点 / 回填失败不断供**（`try/catch`，回答照常返回）；**取数失败未兜底**（未捕获异常 → 500），不夸大 | 路由实现 `try/catch` 仅覆盖埋点与回填；`npm run acceptance` AC-21 只验证已实现降级项 | **AC-21（回归/部分）** |
| 20 | 不新增推送 | 无 `Notification` / `serviceWorker` / 推送通道调用；只落库与返回 | 代码检索；FE-05 既有断言 | FR-MON-10、**AC-19（回归）** |
| 21 | P1-1 同轮重放不推进轮数 | `isReplay` → `frozenUnresolvedRounds` 冻结上一轮计数、不写会话；`duplicate=true` | `tests/db/report-followup-route-be06.test.ts#L377-L401`；`tests/reports/followup-be06.test.ts#L318-L339` | FR-RPT-08 异常分支、AC-19 |
| 22 | P2-1 过期夜锚点 | `stale` 时 `anchor.nightDate = latestNight`，`stale.requestedNight` 保留原选择 | `tests/reports/followup-be06.test.ts#L360-L379`；`tests/db/report-followup-route-be06.test.ts#L358-L374` | FR-RPT-08 异常分支 |
| 23 | P2-2 动作语义 | 无 id / 带新问题 400；id 不存在 404，不返回 `action_taken`、不新建事件 | `tests/db/report-followup-route-be06.test.ts#L403-L427` | AC-19 |
| 24 | P2-7 空白问题与指标 quality | 空白 `question` trim 后 400；指标追问 `quality` 取当前夜等级，其他类型 null 不推测 | `tests/db/report-followup-route-be06.test.ts#L454-L458`、`#L96-L124` | FR-RPT-08、AC-19 |
| 25 | FE-06 接线：候选 `action` 原样回传不被拒 | `view_trend` 已纳入 `FOLLOWUP_ACTION_TYPES`；三个候选 action 原样提交均 200 且回填 `action_taken` | `tests/db/report-followup-route-be06.test.ts#L428-L453` | FR-RPT-08、**AC-19** |

明确不在本任务：AC-16（无界面 / 首屏）、AC-20a（无界面）、FE-06 交互落点、月报 30 天（FR-RPT-03）、
人群数据源（D-9）、AC-25 的 20 题科普集判定（M3）。

### 6.1 RE-04 并入后的 10 条路由回放

`RE-04`（追问路由 + 溯源）未单独出分支，实现并入 BE-06。以下 10 条回放由
`tests/reports/followup-be06.test.ts#L484-L512` 表驱动锁定，判定全部来自 `guard/` 与关键词规则，
不经模型：

| # | 用户追问 | 期望 kind | 期望 metric | 判定来源 |
|---|---|---|---|---|
| 1 | AHI 是多少 | `metric` | `ahi` | 指标词表 |
| 2 | 使用时长怎么样 | `metric` | `usage` | 指标词表 |
| 3 | 漏气高不高 | `metric` | `leak` | 指标词表 |
| 4 | 它是什么意思 | `metric` | `ahi` | 指代 + 会话锚点继承 |
| 5 | 我和同龄人比怎么样 | `population` | `null` | 人群词表（user_ask） |
| 6 | AHI 的依据是什么 | `evidence` | `ahi` | 溯源词表 + 指标 |
| 7 | 我是不是得了睡眠呼吸暂停 | `boundary` | `null` | `overreachKinds` → LB-4 |
| 8 | 我昨晚胸痛 | `urgent` | `null` | `highRiskKinds` → L0 |
| 9 | 今晚吃什么 | `unrouted` | `null` | 超出报告范围 → 统一入口 |
| 10 | 帮我和家人比一下 | `population` | `null` | 家人 + 比较语义 → 只做自身历史 |

补充：真实 API 回放见 §9 第 1、4、9 条；路由级测试同时覆盖锚点继承（`#L97-L115`）与
「越界优先于指标、高危优先于一切」（`#L80-L96`）。

## 7. 门禁结果

均在本分支 `feat/m2-2-be-06` 执行（Linux，`.npmrc` 的 `script-shell` 需覆盖）：

| 命令 | 结果 |
|---|---|
| `npm test --script-shell=/bin/bash` | ✅ 160 个测试文件 / 2260 条用例全部通过（无跳过、无删除） |
| `npm run typecheck --script-shell=/bin/bash` | ✅ `tsc --noEmit` 通过 |
| `npm run acceptance --script-shell=/bin/bash` | ✅ P0 门禁通过；AC-16~AC-28 可执行项通过率 1（含 AC-19 / AC-21 / AC-25 相关项回归） |
| `npm run build --script-shell=/bin/bash` | ✅ Next 15.5 生产构建成功，产物含 `/api/reports/followup`（Dynamic） |
| `npm run verify:pg --script-shell=/bin/bash` | ✅ 真实 Postgres 18.4 14/14 通过（迁移、种子、治疗夜口径、唯一索引、并发去重、回滚演练） |
| `npm run check:placeholders --script-shell=/bin/bash` | ✅ 13 项：confirmed 5 / simulated 8 / pending 0，未新增占位符 |

未执行：`npm run e2e`（需长期运行的服务端，本轮用 §9 的真实 HTTP 调用覆盖追问链路）。

## 8. 待产品 / 医学 / 运营 / 数据确认项

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | `followup_action` 的「未产生」判定口径：以「同一会话开始新一轮」为上一轮结束 | 按该口径实现并测试锁定；不改 BE-03 既有字段语义 | 产品 + 数据（AC-19 / T-2 映射） |
| 2 | 「报告内追问一次解决率」如何从 `followup_type` / `followup_action` 复现 | 只提供事件属性；指标映射待 T-2 | 数据 + 质量 |
| 3 | D-9 同龄人群来源、样本门槛 100 与年龄段 | 不接入、不内置样本，恒按来源不可标注降级 | 运营 + 合规 + 医学 |
| 4 | `reportType` / `surface` 契约措辞是否进入对外文档 | 响应内 `reportTypeNote` 固定文案；对外口径归 PD-02 | 产品 + 合规 |
| 5 | 报告过期阈值 30 天与「重取最新」提示文案 | 采用 PRD FR-RPT-08 的 30 天；提示文案待 PD-02 登记 | 产品 + 合规 |
| 6 | 追问会话上下文的持久化（多实例 / 跨设备） | 本轮进程内内存态；多实例一致性留 M3 / 生产改造 | 技术负责人 |
| 7 | 其他报告接口（weekly / morning / metric）是否同步做设备归属校验 | 本轮只覆盖 comparison + followup，其余登记为未覆盖 | 产品 + 技术（FR-CHAT-09 域） |
| 8 | **遗留 P2**：追问会话上下文未按用户隔离（仅 `sessionId`，同进程复用会串锚点 / 轮数） | 本轮不改，登记于 §5；承接 BE-10 / FR-CHAT-09，落地时改 `user_id + session_id` 双键 | 技术负责人 + 产品（账号 / 家庭共享） |

## 9. 实测记录（真实 API）

启动：`PGLITE_DIR=/tmp/be06-dev-db npm run dev --script-shell=/bin/bash -- --port 3100`（首次报告请求自动写 30 夜种子）。

| # | 场景 | 请求 | 实测结果 |
|---|---|---|---|
| 1 | 指标追问 | `POST /api/reports/followup` `{"question":"AHI 是什么意思","sessionId":"s-live","followupId":"fu-live-1"}` | 200；`anchor={metric:"ahi",path:"/reports/metric?m=ahi",anchorId:"metric-ahi"}`；`tracking={written:1,skipped:0,followupAction:"unknown"}`；正文含当前值、14 晚窗口、`KB-0201` 口径 |
| 2 | 同轮重复请求 | 原样重放 #1 | 200；`duplicate=true`；`tracking={written:0,skipped:1}`；事件未重复落库 |
| 3 | 后续动作回填 | `{"sessionId":"s-live","followupId":"fu-live-1","action":"open_metric"}` | 200；`answer=null`；`tracking={backfilled:1,followupAction:"action_taken"}` |
| 4 | 人群追问 | `{"question":"我和同龄人比怎么样","sessionId":"s-live","followupId":"fu-live-2"}` | 200；`population.status="source_unavailable"`；`comparison.surface="user_ask"`；正文「暂无可靠人群参照…样本 ≥100…不和具体某个人比较」 |
| 5 | 新一轮回填「未产生」 | `s-live2` 先 `fu-live2-1`（AHI），再 `fu-live2-2`（漏气） | 第二次 200；`tracking.backfilled=1`；上一轮 `followup_action` 由 `unknown` → `no_action`（路由级测试同时断言库内取值） |
| 6 | 未登记设备 | `{"question":"AHI 是什么","device":"SIM-404"}` | **404**；`reason="device_not_found"`；无对比/答案数据 |
| 7 | 设备冒充归属 | `{"question":"AHI 是什么","device":"SIM-001","userId":"u-other"}` | **403**；`reason="device_not_owned"` |
| 8 | `reportType` 契约（晨间位） | `GET /api/reports/weekly/comparison?surface=morning` | 200；`reportType="weekly"`、`reportTypeScope="underlying_report"`、`surfaceRole="placement"`，`reportTypeNote` 明确「不表示对比出现位置」 |
| 9 | 诊断越界 | `{"question":"我是不是得了睡眠呼吸暂停","sessionId":"s-live3","followupId":"fu-live3-1"}` | 200；`answer.tier="LB-4"`、`disclaimers` 含 `SA-4`、`outOfReport.reason="boundary_intercepted"`，不给结论 |
| 10 | 报告 >30 天 | `{"question":"AHI 是什么意思","sessionId":"s-live4","night":"2020-01-01","followupId":"fu-live4-1"}` | 200；`stale={requestedNight:"2020-01-01",latestNight:"2026-12-20",note:...}`；正文含「超过 30 天…按最新…重新读取」 |
| 11 | P1-1 同轮重放 3 次 | `s-r2` 首问「今晚吃什么」后，原样重放 3 次 | 首问 `unresolvedRounds=1 / duplicate=false`；3 次重放均 `unresolvedRounds=1 / duplicate=true / candidates=[] / written=0 / skipped=1`；换 `fu-r2-2` 问「明天下雨吗」才到 2 并出 3 张卡 |
| 12 | P2-1 过期夜锚点 | `{"question":"AHI 是什么意思","sessionId":"s-r2-stale","night":"2020-01-01","followupId":"fu-r2-stale"}` | 200；`anchor.nightDate="2026-12-20"`（= `stale.latestNight`），`stale.requestedNight="2020-01-01"` 保留 |
| 13 | P2-2 action 缺 id | `{"sessionId":"s-r2-act","action":"handoff"}` | **400** `reason="action_requires_followup_id"` |
| 14 | P2-2 action 混新问题 | `{"question":"AHI 是什么","followupId":"fu-x","action":"handoff"}` | **400** `reason="action_with_question_unsupported"` |
| 15 | P2-2 action 绑定不存在的轮次 | `{"followupId":"fu-not-exist","action":"handoff"}` | **404** `reason="followup_not_found"`，响应无 `tracking.action_taken` |
| 16 | P2-7 空白问题 | `{"question":"   ","sessionId":"s-r2-blank"}` | **400** `reason="invalid_question"`（不是 200 + `answer=null`） |

## 10. 改动文件

新增：

- `src/app/api/reports/followup/route.ts`（追问下钻接口）
- `src/lib/reports/followup.ts`（路由 + 回答组装 + 幂等键派生）
- `src/lib/reports/followup-context.ts`（会话锚点 / 上一轮 / 连续未解决轮数）
- `src/lib/reports/device-access.ts`（设备归属校验）
- `src/lib/tracking/followup-action.ts`（后续动作取值与动作类型）
- `src/lib/tracking/report-followup-events.ts`（追问埋点）
- `tests/reports/followup-be06.test.ts`（21 条）
- `tests/db/report-followup-route-be06.test.ts`（18 条）
- `docs/m2/be-06-followup-drilldown.md`（本文档）

修改：

- `src/lib/reports/comparison.ts`（新增契约字段，既有字段不变）
- `src/app/api/reports/weekly/comparison/route.ts`（设备归属校验 + `followup_id` 透传）
- `src/lib/tracking/store.ts`（追问事件去重键 + `backfillFollowupAction`）
- `src/lib/tracking/report-comparison-events.ts`（`followup_id` 幂等键 + `followup_action=unknown`）
- `src/lib/tracking/events.ts`（注释登记取值；必填项不变，向后兼容）
- `tests/reports/weekly-comparison-be03.test.ts`、`tests/db/weekly-comparison-route-be03.test.ts`（断言更新：`null`→`unknown`、设备归属、契约字段；未删除任何用例）
- `docs/m2/be-03-weekly-comparison.md`（§3 / §5 / §9 收口登记）
- `docs/m2/fe-05-ac-trace.md`（§7 第 3 项收口登记）
- `docs/m2/m2-task-breakdown.md`（仅加 RE-04 / BE-06 执行状态备注，不改冻结范围与验收）
