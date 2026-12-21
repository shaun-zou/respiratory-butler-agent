# BE-07 生活方式 P1 服务 · 实现与 AC 追溯

- 分支：`feat/m2-3-be-07`
- 切出基线：`feat/m2-3-data-03` / `9834242`（DATA-03 复验 PASS）
- `main` 保持：`f309293`（未合入、未打 tag）
- 本分支只做服务层与 API，不修改 `guard/**`、`rules/thresholds.ts`、AR-09、88/12、血氧去重与 RE-03 判定语义。
- 迁移：新增 `0013_lifestyle_engagement_ack`（询问确认表 + `lifestyle_plans.revision_history` 列），回滚脚本同目录；不改 0000–0012。

## 1. 范围

在 DATA-03 数据层之上补齐 BE-07：

1. 可干预因素选择与主攻因素（含医嘱优先、数据不足只观察、用户拒绝留痕）。
2. 周计划生成、调整、暂停/恢复/完成/结束；计划 ≤3 个微任务强校验。
3. 微任务库（6 类因素 × 3 级）与任务状态/用户锁定。
4. 三态打卡与即时反馈。
5. 生活方式提示：每日 ≤1 条，计入 RE-03/BE-08 全局非安全类提醒配额。
6. 断签与挫败保护：低压询问、三个平级选项、不指责。
7. 归因读取：固定 `not_causal`，缺失一律 `null`。
8. 六个 HTTP 契约路由，统一 `getSeededRuntimeDb()` 初始化。

不做：真实推送通道、模型判定、医学排序权重计算、临床阈值调整、跨用户比较。

## 2. 接口

| 路由 | 方法 | 对应 FR | 说明 |
| --- | --- | --- | --- |
| `/api/lifestyle/factors` | GET / POST | FR-LIFE-01、07~11 | 读取主攻/观察项与六类因素目录；写入评估并确定性选择主攻 |
| `/api/lifestyle/plans` | GET / POST | FR-LIFE-02/03/12/14 | 读取周计划；`action=generate/adjust/status/restore/ack` |
| `/api/lifestyle/tasks` | GET / PATCH | FR-LIFE-03/12 | 读取微任务；改状态 / 用户锁定 |
| `/api/lifestyle/checkins` | GET / POST | FR-LIFE-04/05/06 | 三态打卡 + 即时反馈；一周打卡与断签/暂停期末询问（含 `ackKey` / `promptKind` / `acknowledged`） |
| `/api/lifestyle/tips` | POST | FR-LIFE-05 | 生成到点提示；每日 ≤1，计入全局配额 |
| `/api/lifestyle/attributions` | GET / POST | FR-LIFE-13/14 | 读取/写入归因与阶段复盘；固定 `notCausal=true`，`causalLabel` 四态 |
| `/api/lifestyle/weights` | GET / POST | FR-LIFE-09 | 体重序列（区间读取，缺失 null）与幂等写入（同日同来源 1 行） |

约定：

- 用户缺省为 `SEED_USER_ID`，与既有 M1/M2 演示口径一致。
- 错误码：校验失败与非法状态迁移 400 `invalid_input`；计划/任务不存在 404；超出 3 个微任务 400 `task_limit_exceeded`；已结束计划的**内容/任务/新打卡**冻结 409 `plan_ended_frozen`。`completed → active`、`ended → active` 等非法状态迁移统一 400，不允许落到 500。
- `at` 为 ISO 时间，缺省 `resolveNow()`；`weekStart` 为本地日 `YYYY-MM-DD`，生成时归一到周一。

## 3. 关键契约

### 3.1 主攻因素（FR-LIFE-01）

确定性顺序：

1. 用户拒绝（`excluded=true`）：写 `excluded`，本季度不进入主攻/观察，保留 `excludedUntil` / `excludedReason`。
2. 医嘱指定重点（`doctorPriority=true`）且信号存在、可执行、有效晚数 ≥3：最高优先级，多个按已确认 `rank` 再按因素码。
3. 其他候选：只有一个可主攻时直接选它；多个候选必须有调用方/医学已确认 `rank`，取最小。
4. 多候选但没有 `rank`：**不计算权重**，主攻为 `null`，返回 `rankNote` 说明待确认（DATA-03 §9 A-9、D-10）。
5. 有效晚数 <3、单晚孤例、设备不支持：不进入主攻；可进入观察（最多 2 个）。
6. 无主攻：`selectionReason=null`；只有确实存在 <3 晚时 `parkedNote` 才说「有效数据不足 3 晚」，否则说「排序权重待确认」。
7. 显式 `primaryFactor` 与 `observationFactors`（`generate` / `adjust`）都必须尊重用户拒绝：落库 `role=excluded` 且 `excludedUntil` 未过期时返回 400；过期放行。拒绝判断统一用服务端当前时间，不使用调用方 `at`，避免未来日期绕过。

### 3.2 计划 ≤3 与 locked 跨版本（FR-LIFE-02/12）

- 服务层在 `mergeLockedTasks` 强校验：合并后的任务数 >3 直接抛 `task_limit_exceeded`，不依赖数据库 CHECK 兜底，也不产生新 revision。
- 数据层不会自动保留 locked（DATA-03 §4.6）。BE-07 在每次 `adjust` / 同周 `generate` 时读取当前 revision 的 locked 任务，**显式并入**新任务集：
  - 同键任务强制 `locked=true`，内容以锁定任务为准；
  - 锁定任务不在调用方新任务集里时自动追加；
  - 带入后超过 3 个则拒绝改版，revision 保持原值。
- 跨周生成时，上一周 locked 任务也会带入新周，避免自动降级丢任务；锁定任务先占名额，剩余名额再生成主攻/观察任务，全部锁定（3 个）时新周不再新增任务。
- 契约测试：`tests/lifestyle/be-07-plans.test.ts` 的 locked 带入/超限/跨周 3 个锁定三例，`tests/db/lifestyle-service-route-be07.test.ts` 的 HTTP 409/带入断言。

### 3.2.1 版本恢复（FR-LIFE-12/14）

- `POST /api/lifestyle/plans action=restore`，复用 `restoreLifestylePlanRevision`：
  - 缺省 `targetRevision` 恢复上一版（`previous_snapshot`）；
  - 显式 `targetRevision` 从 `revision_history`（0013 起按版本追加）取元数据快照；
  - `ended` 计划 409 `plan_ended_frozen`；revision 不存在/不是历史版本/当前版本 400 `invalid_input`；
  - 恢复写成新 revision；当前 revision 的 locked 任务显式带入，带入后超过 3 个 400 `task_limit_exceeded`；
  - GET `/plans` 的 `plans[].revisions` 回显可恢复版本（升序、去重），供 FE 选择 `targetRevision`。

### 3.3 ended 冻结与任务级变更（按 DATA-03 §4.1 写明）

- 数据层已保证：`ended` 为终态，内容/状态/原因变更拒绝，只允许原样 `unchanged`。
- BE-07 决策：**任务级变更同样冻结**。依据 DATA-03 §4.1「`ended` 同时冻结内容：任何内容/状态/原因变更都拒绝」——任务状态、`locked`、以及已结束计划的新打卡都视为已关闭计划的内容/记录变更。
- 表现：
  - `adjust` 内容修改 → 409；
  - `status` 从 `ended` 恢复为 `active` / `paused` / `completed` → 400 `invalid_input`（非法状态迁移，ended 为终态）；
  - `PATCH /tasks` 改状态或锁定 → 409；
  - `POST /checkins` 新打卡 → 409。
- 历史打卡与历史任务保留只读回看，不删除、不重写。

### 3.4 提示每日 ≤1 与全局配额（FR-LIFE-05）

- 提示以 `LA-3`、非安全类进入 BE-08 `dispatchNotification`，占用 `reminder_quota_slots` 的非安全类日预算（每日 2 条），不新增第二套配额。
- 每日 ≤1：
  1. 先查当日 `lifestyle_tip:<localDate>` 是否已有落库记录（delivered / recorded / missing 都算已提示）；
  2. 有则返回 `lifestyle_daily_cap`，不再调用调度、不新增记录；
  3. 单进程内用串行队列包裹整个“查询上限 → 派发”过程，10 并发同键只触达 1 条；
  4. 同日同窗口并发再由 RE-03 去重键 + 唯一索引兜底。
- 提示类型按本地日派生（`lifestyle_tip:YYYY-MM-DD`）：避免 RE-03 同类 48h 冷却把「每日可提示一次」变成「每两天才提示」；档位、静默、去重、日预算仍全部复用 RE-03。
- 夜间 23:30–07:00（含用户自定义加严窗口）：直接返回 `quiet_hours`，**不落库、不占配额**。
- 全局额度用尽：返回 `budget`，不产生 delivered 记录；已触达记录中 `push=not_configured`，不声称已推送。
- `nightDate` 不参与上限判定：服务端按 `at` 派生本地日，响应 `localDate` 为实际值；调用方传任意 `nightDate` 都绕不开每日 ≤1。
- 显式 `taskId` 同样校验：任务必须 active、当前时间在任务锚点内、且当天未打卡；否则返回 `no_task` / `no_due_task` / `already_checked_in`，不能绕过 FR-LIFE-05。
- 夜间免打扰优先于任务选择：夜间直接 `quiet_hours`，不因锚点不匹配改返回 `no_due_task`。
- 复制类提示文案不承诺疗效，不出现诊断/因果词。

### 3.5 三态打卡与断签（FR-LIFE-04/06）

- 三态：`done` / `not_done` / `alternative`；不评分、不排名。
- 同任务同日同状态幂等 `unchanged`；改状态视为当天更正，保留首次 `created_at`，更新 `updated_at`。
- 反馈最多 2 句：
  - `done + mismatch`：温和指出「设备数据和打卡不一致，这次以设备数据为准」，不指责；
  - 有设备数据且一致/不一致才提「设备数据」；
  - 无设备数据只回「已记录」，并说明下次有数据再看变化；
  - 没做到不说教，给更小版本。
- `retired` 任务拒绝打卡：返回 400 `invalid_input`，不写新记录。
- 断签：
  - 断签低压询问只对 `active` 计划出；`completed` / `ended` 不出；
  - 以最近打卡日（无打卡则计划开始日）计算天数；≥3 天触发低压询问，≥7 天标记模块闲置；
  - 文案固定「最近是不是太忙？要不要把计划减到一件。」；
  - 三个平级选项：暂停一周 / 换个更小的任务 / 这次先不做；
  - 用户选「这次先不做」后，`POST /plans action=ack` 在服务端留痕（`kind=interruption_skip`），
    本计划**当前 revision** 不再返回询问（`copy=null`、`options=[]`，`acknowledged=true`）；
  - 计划改版或恢复产生新 revision 后，旧确认不匹配新 revision，重新按规则判断；
  - 不展示历史完成率对比，不使用「连续中断 / 失败 / 又没做」等负向词。
- 暂停期末恢复询问（FR-LIFE-06 例外，本分支已实现）：
  - 暂停计划到达所在周周日（`weekStart + 6`）后，`GET /checkins` 返回一次恢复询问
    「计划暂停到本周末，想继续的话可以随时恢复。」与两个平级选项（恢复计划 / 再暂停一周）；
  - 到期前不返回任何暂停文案，避免每次 GET 重复；
  - 用户确认（`kind=pause_resume`）后不再重复；计划恢复 `active` 时清除该确认，
    下一次暂停到期末可再次询问。

### 3.5.1 询问确认留痕（0013）

- `POST /api/lifestyle/plans action=ack`，body：`{ userId?, weekStart?, kind, ackKey? }`；
  `kind` 只允许 `interruption_skip` / `pause_resume`。
- `GET /checkins` 的 `engagement` 增加（既有字段不破坏）：
  - `promptKind: 'interruption' | 'pause_resume' | null`：当前应展示的询问类型；
  - `ackKey: string | null`：确认标识，FE 原样回传；无询问为 `null`；
  - `acknowledged: boolean`：该询问是否已在服务端确认；确认后 `copy=null`、`options=[]`。
- 幂等与并发：唯一键 `(user_id, plan_id, plan_revision, kind)`，`ack_key = planId|revision|kind`；
  重复确认返回 `unchanged`，并发同键只落 1 行（唯一索引兜底，不抛 23505）。
- 校验：没有对应询问（未到期末的暂停、无断签的 active 计划）400；`ackKey` 与当前 revision 不一致 400。
- 字段口径：只存 `ack_key`、`kind`、版本与时间，不存自由文本、不做情绪/完成率评分。

### 3.5.2 0013 迁移与回滚

- 前滚 `drizzle/0013_lifestyle_engagement_ack.sql`：
  - `lifestyle_engagement_acks(id, user_id, plan_id, plan_revision, kind, ack_key, created_at)`；
  - 唯一索引 `lifestyle_ack_user_plan_revision_kind(user_id, plan_id, plan_revision, kind)`；
  - 普通索引 `lifestyle_ack_user_created(user_id, created_at)`；
  - CHECK `lifestyle_ack_kind_check(kind in ('interruption_skip','pause_resume'))`；
  - `lifestyle_plans.revision_history jsonb NOT NULL DEFAULT '[]'`。
- 回滚 `drizzle/rollback/0013_lifestyle_engagement_ack.down.sql`：删 ack 表 + 删 `revision_history` 列；
  演练命令 `npm run db:rollback -- --file drizzle/rollback/0013_lifestyle_engagement_ack.down.sql [--reapply]`，
  `verify:pg` 覆盖 down 0013 → 0012 → 0011 → up 0011 → 0012 → 0013 的完整重放。
- 影响面：只做加法；0011/0012 六表与体重序列结构不变，既有字段与查询不受影响。

### 3.6 归因（FR-LIFE-13/14）

- 固定 `notCausal=true`；`causalLabel` 按有效结论返回四态，不再对所有结论固定「观察到变化」：
  - `observed`：观察到变化，不构成因果结论。
  - `not_observed`：未观察到变化，不构成因果结论。
  - `cannot_attribute`：本期无法单独归因，不构成因果结论。
  - `insufficient_sample`：样本不足，只展示趋势，不构成因果结论。
  - 样本晚数 `null` 或 `<3` 一律回 `insufficient_sample`；样本足够但结论缺失回 `cannot_attribute`，
    不代替用户下结论。四条契约测试见 `be-07-attributions.test.ts`。
- 结论只允许：观察到变化 / 未观察到变化 / 本期无法单独归因 / 样本不足只展示趋势。
- 缺失一律 `null`：执行段、中间指标、结果指标、样本晚数、执行周数、可比性、混杂因素、结论、下一步、复盘均可为 `null`，并回显 `missingFields`。
- 样本 <3 晚只标注「只展示趋势」，不判断效果。
- **服务层强制**：`sampleNights` 为 `null` 或 `< 3` 时禁止写 `observed` / `not_observed`，只允许 `insufficient_sample` / `cannot_attribute`；违反返回 400。读取历史脏数据时同样归一为 `insufficient_sample` 并清空 `conclusionNote`，不允许「观察到变化」与「样本缺失/不足」并存。
- 混杂因素 `null` 表示未评估，`[]` 表示已评估但没有记录到；两者不混用。
- 执行段按 `periodStart/periodEnd` 计算完成率，不读取当前时刻；无计划时返回 404，不补 0。

## 4. 文件

新增：

- `src/lib/lifestyle/calendar.ts`：本地日 / 周一归一 / 天差。
- `src/lib/lifestyle/library.ts`：6 类因素 × 3 级微任务库、因素标签与行为边界、目录回显。
- `src/lib/lifestyle/copy.ts`：模板文案、固定声明、断签选项、文案自检。
- `src/lib/lifestyle/errors.ts`：服务错误码与 HTTP 状态。
- `src/lib/lifestyle/factor-service.ts`：因素选择/主攻/观察/拒绝留痕。
- `src/lib/lifestyle/plan-service.ts`：周计划生成、调整、恢复、≤3、locked 带入、ended 冻结、任务状态、完成率。
- `src/lib/lifestyle/checkin-service.ts`：三态打卡、反馈、断签/暂停期末询问与确认。
- `src/lib/lifestyle/engagement-ack.ts`：询问确认留痕（0013）的幂等写入、读取与暂停恢复重置。
- `src/lib/lifestyle/tip-service.ts`：提示时机、每日 ≤1、全局配额、夜间静默。
- `src/lib/lifestyle/attribution-service.ts`：归因读取/写入、四态 `causalLabel` 与缺失字段。
- `src/app/api/lifestyle/{factors,plans,tasks,checkins,tips,attributions,weights}/route.ts`：七个 API 路由。
- `src/app/api/lifestyle/shared.ts`：路由错误映射。
- `drizzle/0013_lifestyle_engagement_ack.sql` + `drizzle/rollback/0013_lifestyle_engagement_ack.down.sql`：ack 表、唯一索引/CHECK、`revision_history` 列。
- `tests/lifestyle/be-07-{factors,plans,checkins,tips,attributions}.test.ts`：服务层测试。
- `tests/db/lifestyle-service-route-be07.test.ts`：HTTP 契约测试（含 restore / ack / weights）。
- `tests/db/lifestyle-ack-0013.test.ts`：0013 前滚与回滚演练。
- `docs/m2/be-07-lifestyle-service.md`：本文件。

修改：

- `src/lib/db/schema.ts`：新增 `lifestyleEngagementAcks`、`LIFESTYLE_ACK_KINDS` 与 `lifestylePlans.revisionHistory`（与 0013 一致）。
- `src/lib/lifestyle/plans.ts`：内容变更追加 `revision_history`；`restoreLifestylePlanRevision` 支持 `targetRevision` 与 locked 带入。
- `scripts/verify-postgres.ts`：BE-07 真实驱动检查补充恢复、体重幂等、断签确认与 0013 结构/回滚演练。

未修改：0000–0012 历史迁移、`guard/**`、`rules/thresholds.ts`、AR-09/88-12/血氧去重/RE-03 判定语义；DATA-03 只做加法（`revision_history` 列与 ack 表，均由 0013 承载）。

## 5. FR 追溯

| FR | 实现 | 测试证据 |
| --- | --- | --- |
| FR-LIFE-01 可干预因素与主攻 | `factor-service.ts`；`POST/GET /api/lifestyle/factors` | `be-07-factors.test.ts`：医嘱优先、不足 3 晚只观察、无 rank 不计算、拒绝留痕、旧观察降级、10 并发 |
| FR-LIFE-02 周计划 | `plan-service.ts`；`POST /plans action=generate` | `be-07-plans.test.ts`：周一归一、3 任务、幂等、仅观察计划、10 并发 |
| FR-LIFE-03 微任务库/状态 | `library.ts`；`tasks` 路由 | `be-07-factors.test.ts`：6×3 库；`be-07-plans.test.ts`：active↔paused、retired 终态 |
| FR-LIFE-04 三态打卡 | **部分**：`checkin-service.ts` 服务层完成；页面三态交互与设备数据接入由 FE-07 承接 | `be-07-checkins.test.ts`：三态、≤2 句、无设备数据、done+mismatch、retired 拒绝、更正、10 并发、ended 冻结 |
| FR-LIFE-05 提示时机/打扰 | `tip-service.ts`；`POST /tips` | `be-07-tips.test.ts`：每日 ≤1、全局配额、budget、夜间静默、次日可提示、10 并发 |
| FR-LIFE-06 断签挫败保护 | `checkin-service.ts` + `engagement-ack.ts`；`GET /checkins`、`POST /plans action=ack` | `be-07-checkins.test.ts`：≥3 天低压询问、3 平级选项、不展示完成率、选「这次先不做」后本 revision 不再询问、改版后重新判断、暂停期末一次恢复询问、恢复 active 重置、6 并发确认只落 1 行 |
| FR-LIFE-07 饮酒/镇静 | **部分**：服务层库/边界文案；页面与个体化话术由 FE-07 承接 | `be-07-factors.test.ts`：3 级；`be-07-plans.test.ts`：主攻可生成 |
| FR-LIFE-08 体位 | 库 `position-*`、靠背垫物品类型 | 同上；计划主链路默认使用体位 |
| FR-LIFE-09 体重 | 库 `weight-*`、观察项生成；`/api/lifestyle/weights` 复用 `recordWeight` / `listWeightSeries` | `be-07-plans.test.ts`；`lifestyle-service-route-be07.test.ts`：区间读取、缺失 null、0/负数 400、同日同来源 6 并发 1 行 |
| FR-LIFE-10 鼻塞/过敏 | **部分**：服务层库/环境护理边界；页面与量表由 FE-07 承接 | 同上 |
| FR-LIFE-11 作息/运动 | 库 `sleep_regularity-*`、`exercise_timing-*` | 同上，六类因素逐一生成 |
| FR-LIFE-12 动态调整 | **部分**：服务层完成 <30% 降级、30–80% 维持、连续两周 ≥80% 升级、locked 带入与版本恢复；调整交互与解释由 FE-07 承接 | `be-07-plans.test.ts`：降级、升级、locked 带入、超限拒绝、恢复上一版/指定版本、ended 冻结、状态迁移 400 |
| FR-LIFE-13 归因读取 | `attribution-service.ts`；`GET/POST /attributions` | `be-07-attributions.test.ts`：固定 notCausal、缺失 null、样本 <3、混杂语义、revision |
| FR-LIFE-14 阶段复盘（P2） | **部分**：服务层支持 `nextAction` / `review` 字段与回读；阶段复盘页面与文案由 FE-07 承接 | `be-07-attributions.test.ts`：nextAction/review 往返；P2 不额外扩面 |

## 6. AC 追溯

| AC / 约束 | 落点 | 证据 |
| --- | --- | --- |
| AC-19 埋点对照 | 路由只做服务调用，不新增埋点事件；沿用现有链路 | `npm run acceptance`：AC-19 ✅；路由测试不新增事件 |
| AC-11 分级与打扰预算 | 提示走 `LA-3` 非安全类，复用日预算 2 条与槽位 | `be-07-tips.test.ts`：tip 后 remaining=1，补一条普通提醒后 remaining=0，第三条 budget |
| AC-12 数据缺失即沉默 | 缺失一律 null；无设备数据只回「已记录」；归因 missingFields | `be-07-checkins.test.ts`、`be-07-attributions.test.ts` |
| AC-28 归因可追溯/无因果措辞 | 固定 `not_causal` + 四态 `causalLabel`（均带「不构成因果结论」）；结论枚举；样本晚数说明 | `be-07-attributions.test.ts`、`be-07-tips.test.ts` 文案自检 |
| AC-09 不拿 0 冒充缺失 | 完成率/样本/指标无数据为 null；真实计数 0 保留为 0 | `be-07-plans.test.ts`：仅观察计划 completionRate=null；归因缺失 null |
| DATA-03 §4.6 locked 契约 | 自动显式带入；超限拒绝改版；同键强制 locked | `be-07-plans.test.ts`、路由契约测试、`verify:pg` |
| DATA-03 §4.1 ended 冻结 | 内容/任务/打卡冻结 409；`ended→active` 按非法迁移 400 | `be-07-plans.test.ts`、`be-07-checkins.test.ts`、路由测试 |
| D-10 / A-9 不计算排序权重 | 只接受 `rank`；无 rank 不指定主攻 | `be-07-factors.test.ts` |
| A-6 微任务库不入库 | `library.ts` 内存维护，仅存 key + 快照 | `be-07-factors.test.ts` 六表外无库表；DATA-03 迁移未改 |
| A-2 / DATA-03 P2-5 周计划周一归一 | `mondayOf`，非周一输入回显 `weekStartNormalized` | `be-07-plans.test.ts` |
| A-3 打卡本地日 | `checkinDate` 独立于治疗夜 | `be-07-checkins.test.ts` |
| A-5 归因固定 not_causal | 数据层 + 服务层双重固定 | `be-07-attributions.test.ts`、`verify:pg` |
| P1-1 状态迁移错误码 | 非法迁移统一 400；冻结内容 409；禁止 500 | `be-07-plans.test.ts` 的 completed→active / ended→active；路由测试 |
| P1-2 拒绝因素显式指定 | 主攻与观察项都校验 `excluded` 与 `excludedUntil`，服务端时间判断 | `be-07-plans.test.ts` generate/adjust 各一例（未过期 400、过期放行、正常观察不变） |
| P1-3 样本门槛 | `null` 或 `<3` 晚拒绝 observed/not_observed；读侧归一 | `be-07-attributions.test.ts` null/1/2/3 晚边界 |
| P2-8 归因执行段周期 | 按 periodStart/periodEnd，不读当前时刻 | `be-07-attributions.test.ts` 2 天周期 |
| P2-9 多医嘱无 rank | 不按因素码取舍，保留 rankNote | `be-07-factors.test.ts` |
| FE-07 复核 P1-1 `causalLabel` 四态 | `causalLabelFor` 按有效结论返回 observed / not_observed / insufficient_sample / cannot_attribute；样本 null 或 <3 一律 `insufficient_sample`；`notCausal` 恒 true | `be-07-attributions.test.ts` 四条契约（含样本缺失/不足/足够/结论缺失）；路由测试样本缺失标签 |
| FE-07 复核 P1-2 版本恢复 | `POST /plans action=restore`：上一版或指定 `targetRevision`；ended 409；revision 不存在 400；恢复后 ≤3（含 locked 带入）；产生新 revision | `be-07-plans.test.ts` 恢复五例；路由测试；`verify:pg` |
| FE-07 复核 P1-3 体重序列 | `GET/POST /api/lifestyle/weights`；复用 DATA-03 `recordWeight` 唯一键与幂等；缺失 null、0/负数 400；同日同来源并发 1 行 | `lifestyle-service-route-be07.test.ts` 三例；`verify:pg` |
| FE-07 复核 P1-4 询问确认留痕 | 0013 `lifestyle_engagement_acks` + `revision_history`；`GET /checkins` 返回 `promptKind` / `ackKey` / `acknowledged`（既有字段不变） | `be-07-checkins.test.ts` 四例；`lifestyle-ack-0013.test.ts`；`verify:pg` 结构 + 回滚演练 |

## 7. 验证

Linux 下均带 `--script-shell=/bin/bash`：

```bash
npm test --script-shell=/bin/bash
# 179 files / 2595 tests 全部通过

npm run typecheck --script-shell=/bin/bash
# tsc --noEmit 通过

npm run acceptance --script-shell=/bin/bash
# P0 门禁通过；AC-16~AC-28 可执行项通过率 1

npm run build --script-shell=/bin/bash
# 构建通过，包含 /api/lifestyle/{factors,plans,tasks,checkins,tips,attributions,weights}

npm run verify:pg --script-shell=/bin/bash
# Postgres 真机验证 28/28 通过
# 新增：0013 结构检查、BE-07 恢复/体重/断签确认、down 0013 → 0012 → 0011 → up 重放演练
```

## 8. 待确认项

1. **排序权重（D-10 / A-9）**：本服务不计算「证据强度 × 可控度 ÷ 执行成本」。多候选且调用方未给 `rank`、也无医嘱重点时，主攻为 `null`，只保留观察。需负责人确认该保守口径是否可接受，或提供已确认 `rank` 的来源。
2. **首次能力级默认值**：未传 `abilityLevel` 时首次计划默认 1 级（门槛从低到高）。PRD 未明确首次默认值，需产品确认。
3. **提示类型按日派生**：为避免 RE-03 同类 48h 冷却导致「每两天才提示」，提示类型使用 `lifestyle_tip:<localDate>`；档位/日预算/静默/去重仍复用 RE-03。需负责人确认该解释是否符合「同类冷却」原意。
4. **ended 任务级冻结**：BE-07 按 DATA-03 §4.1「任何内容变更都拒绝」把任务状态、locked、新打卡也冻结，比数据层更严格。需确认是否保留该更严格口径。
5. **真实推送**：当前 `push=not_configured`，只做应用内消息与落库；接入真实通道前不能对用户声称已推送。
6. **多进程提示竞态**：单进程内已串行化；若未来多进程/多实例部署，同日不同窗口的极端并发仍可能各落一条。已登记为遗留项 P2-10，由 FE-07 / M2-5 承接。
7. **FR-LIFE-09 体重序列**：`/api/lifestyle/weights` 只是 DATA-03 `recordWeight` / `listWeightSeries` 的 HTTP 封装，唯一键与幂等仍由数据层保证；BE-07 不重复计算 BMI 或「连续 4 周上升」判定，该判定属后续指标/医学确认范围。

## 9. 遗留项与承接

P2-2/P2-12 已清理：移除不可达的 `locked_task_dropped` / `no_primary_factor` 错误码，文档错误码表与实际路由一一对应；locked 超限统一 `task_limit_exceeded`，无主攻不报错而返回 `primaryFactor=null + rankNote`。

FE-07 复核四项已补齐：`causalLabel` 四态、`action=restore`、`/api/lifestyle/weights`、询问确认留痕（0013）。原「暂停后的期末一次恢复询问」不再列为遗留项；确认留痕与计划版本绑定，多实例下由唯一索引兜底。

| 编号 | 遗留问题 | 影响 | 承接 |
| --- | --- | --- | --- |
| P2-5 | 同一用户“不同内容”并发编辑仍是最后写入者胜；同内容并发已收敛 | 极端并发下可能覆盖另一版内容 | FE-07 串行化编辑 / 乐观锁；M2-5 多版本合并 |
| P2-10 | 多进程/多实例部署时，同日不同窗口的提示并发理论上可各落一条 | 每日 ≤1 在单进程严格成立，多实例需数据库兜底 | FE-07 / M2-5 增加局部唯一索引或分布式锁 |
| P2-11 | 真实推送通道未接入，`push=not_configured` | 只能应用内消息与落库，不能声称已推送 | FE-07 / M2-5 接入推送通道与回执 |
| `excludedUntil` 过期边界 | 过期只解除显式主攻/观察的 400 拦截；`role` 仍保持 `excluded`，不会自动重新纳入主攻或观察，需重新评估选择 | 过期后用户仍需主动重新选择 | BE-07 保持现状；FE-07 在页面提示重新评估 |
| `locked` / 任务级冻结 | 保持现状：locked 跨 revision 显式带入；ended 内容、任务状态、locked、新打卡冻结 | 无 | 本轮不调整 |
| 恢复后的历史回放 | `revision_history` 从 0013 起累加；0013 之前的老计划只能恢复 `previous_snapshot` 一版 | 老数据无法恢复到更早版本 | 保持现状；如需回补由 M2-5 数据迁移处理 |
