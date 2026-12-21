# M2-3 BE-08 通知配额与免打扰服务 · AC 追溯

> 分支：`feat/m2-3-be-08`（从 `feat/m2-3-re-03` 的 `8d62e74` 切；main 保持 `f309293`，未合 main、未打 tag）
> 依据：`docs/m2/m2-task-breakdown.md#L43`（BE-08）、`#L42`（RE-03）、`docs/m2/m2-scope.md#L50`（S5 / D-3）、
> `docs/m2/m2-architecture-review.md#L88`（旧编号 BE-03「通知配额与免打扰服务」）、PRD V1.3.5 `FR-MON-08/09`、`FR-PREP-08`、§7.4；
> 承接 `docs/m2/re-03-ac-trace.md` §9 U-1 / U-4、§11 R-3 / R-5 / R-8 与 §8 A-8 / A-11
> 性质：服务与接口交付，不是医学判定；**E-1 / E-2 / E-3 继续有效**，不代表 M2 通过，不安排灰度

## 1. 范围与边界

任务表原文：输入 RE-03；输出「配额服务 + 埋点」；验收「跨设备一致；超限降级；免打扰可恢复」；AC-19。

| 类别 | 内容 |
|---|---|
| 交付 | `GET/POST /api/reminders/quota`；`src/lib/monitor/notification-quota.ts`（读设置 + 判定 + 配额快照）；`policy` 路由打通用户自定义窗口 |
| 免打扰 | 读 `profile.reminder_rules.config.reminder.quiet{Start,End}`，缺省/非法回落 **23:30–07:00**；起止相同视为**关闭**，关闭后下一次请求立即恢复触达 |
| 超限降级 | 复用 RE-03：强度档位、`dailyCap`、`reminder_quota_slots` 槽位、`urgentPenetrationDailyMax`、夜间穿透白名单；本分支不新增第二套阈值或判定 |
| 跨设备 | 计数 / 去重键 / 配额槽位以服务端数据库为准，同一用户多设备共享；**无真实推送通道**，`push` 恒为 `not_configured` |
| 不做 | 真实推送通道、次日顺延队列（U-2/U-3）、提醒设置页（FE-03）、自适应强度状态机（RE-03a A-6）、用药必达（A-7）、MB 事件名映射（T-2）、跨用户比较 |
| 不改 | `src/lib/guard/**` 判定语义、`thresholds.ts` 数值、AR-09 夜间不穿透、血氧 88 / 12 与去重、RE-03 既有落库与去重键语义 |
| 迁移 | **本分支不新增表/列**（设置仍在既有 `profile` JSONB 内），故无新迁移，未改 `drizzle/0000`~`0010` |

## 2. 实现文件

| 文件 | 作用 | 关键位置 |
|---|---|---|
| `src/lib/rules/reminder-policy.ts` | 免打扰窗口解析/判定/恢复时刻；`quietWindow` 参数化；穿透判定传 `inQuietWindow` | `DEFAULT_QUIET_WINDOW`（常量由 `night-window` 派生）；`resolveQuietWindow`；`isQuietAt`；`nextQuietResumeAt`；`quietWindowEnabled`；`reminderWindowOf`（可选窗口）；`reminderDedupeKey`（可选窗口）；`resolveReminderPolicy`（第三参数）；`decideReminder` |
| `src/lib/rules/alerts.ts` | `DeliveryContext.inQuietWindow`：静默判定与窗口同源，缺省仍按 `night-window` | `DeliveryContext`；`decideDelivery`（抑制顺序不变） |
| `src/lib/rules/night-penetration.ts` | `PenetrationInput.inQuietWindow`：复用同一份白名单，缺省仍按 23:30–07:00 | `PenetrationInput`；`decidePenetration` |
| `src/lib/monitor/reminder-dispatch-store.ts` | 判定/事务/槽位/幂等不变，新增可选 `quiet` 入参 | `DispatchReminderInput.quiet`；`dispatchInTransaction`；`loadReminderQuotaState`（`quiet`） |
| `src/lib/monitor/notification-quota.ts` | **BE-08 服务**：读 preference、配额快照、免打扰状态、恢复时刻、推送/一致性说明、判定+回显 | `loadReminderPreference`；`loadNotificationQuotaState`；`dispatchNotification`；`PUSH_TRANSPORT` / `CROSS_DEVICE_NOTE` / `PUSH_HONESTY_NOTE` |
| `src/app/api/reminders/quota/route.ts` | 新路由：GET 配额+免打扰；POST 判定+落库+「实际是否推送」 | `GET`；`POST`；`quietLabel`（不导出，避免 Next 路由导出校验） |
| `src/app/api/reminders/policy/route.ts` | 打通 U-1：策略/静默状态读用户自定义窗口（缺省不变） | `loadPreference`；`GET` 的 `quiet` 字段；`POST` 传 `quiet` |
| `scripts/verify-postgres.ts` | 新增「BE-08 自定义免打扰与跨设备同键（真实驱动）」检查 | 第 10 项检查 |

路由初始化统一走 `getSeededRuntimeDb()`，未新增模块级 `dbPromise`。

## 3. 免打扰判定矩阵（确定性）

| 输入 | 解析结果 | 说明 |
|---|---|---|
| 无档案 / 无 `reminder` 块 | `23:30–07:00`，`source=default`，`enabled=true` | 与 RE-03 完全一致，`night-window` 常量为唯一来源 |
| 合法自定义 `quietStart/quietEnd` | 用户窗口，`source=profile`，`enabled=true` | 允许跨零点；左闭右开（`07:00` 已恢复） |
| `quietStart === quietEnd` | 保留取值回显，`enabled=false` | 视为**关闭免打扰**（零长度），任何时刻都按日间判定 |
| 任一字段非法 / 缺字段 | 整体回落缺省，`source=default` | 与 `profile/config#parseConfig` 的整块校验一致，不猜用户意图 |

| 时刻 | 窗口 | LA-1~LA-3 | LA-4 |
|---|---|---|---|
| 窗口内 | `quiet` | `silent`：只落 `recorded`、不占日预算、渠道为空 | 走 `decidePenetration` 白名单；未命中 `not_penetrable`；达上限 `urgent_cap` |
| 窗口外 | `daytime` | 按档位/冷却/合并/预算判定 | 按日间处理，仍受每日 ≤1 上限（不再套白名单） |
| 免打扰关闭 | `daytime` | 立即恢复触达 | 同上；每日 ≤1 上限不变 |

穿透白名单未改：`ACUTE_SYMPTOM` / `SELF_HARM` / `DEVICE_NO_AIRFLOW` 可穿透；`PARAM_REQUEST`（AR-21）、AR-16 等未知码不穿透。自定义窗口只改变「何时算静默」，不改变白名单成员。

## 4. 配额与跨设备一致性（可验证范围）

| 项 | 口径 | 证据 |
|---|---|---|
| 配额来源 | 直接复用 RE-03：非安全类 `min(档位上限, dailyAlertBudget)`；LA-4 `urgentPenetrationDailyMax=1` | `loadNotificationQuotaState.policy`；`tests/db/notification-quota.test.ts` §超限降级 |
| 超限降级 | 第 3 条 → `budget`、`record.action=skipped`、`remaining=0`；LA-4 独立配额仍可触达 | 同上；路由用例 |
| 并发同键 | 唯一索引 `reminder_dispatch_dedupe` 兜底，10 并发只 1 行、1 个槽位 | `tests/db/notification-quota.test.ts` §跨设备一致性；`verify:pg` BE-08 检查 |
| 并发不同键 | 槽位唯一索引决定胜负，4 并发非安全类只发 2 条、2 个槽位 | 同上 |
| 跨设备一致 | 两台「设备」读到同一份 `counts/remaining/urgentRemaining`；`consistency.scope=server_db` | 同上 |
| 设备标识 | `deviceId` 只回显与留痕说明（`device.persisted=false`），**不落库**：当前无设备级状态表，不假装有 | 路由/服务响应 |
| 时区 | 仍按服务器本地日 `[00:00, 次日 00:00)` 归日（与 RE-03 一致） | `loadReminderCounts`；R-5 未关闭 |

**连接层一致性边界（如实标注）：** 本分支可验证的是「同一 Postgres 上多连接/多请求共享计数与槽位」，不是真实多端推送一致性（R-8）。`verify:pg` 的双连接交替仍是串行语义验证，不是多进程压测。

## 5. 无真实推送通道（不得假装已推送）

| 字段 | 取值 | 含义 |
|---|---|---|
| `channels` | 规则允许形态（`in_app` / `push`） | 只描述策略，不代表已送达 |
| `delivery.push` | 恒 `not_configured` | 未接入真实推送 |
| `delivery.actuallyPushed` | 恒 `false` | 没有发生任何真实推送 |
| `delivery.inApp` | `deliver && channels 含 in_app` | 仅站内记录 |
| `push.available` | `false` | 与 `PUSH_HONESTY_NOTE` 一起回显 |
| `copy` | 「已生成站内触达记录；推送通道未接入，未实际推送。」 | 不含「已推送」「已通知」等表述 |

## 6. AC 追溯

| AC | 任务表口径 | 本分支贡献 | 证据 | 判定 |
|---|---|---|---|---|
| **AC-19** 埋点与口径一致 | BE-08 主 AC | 输出确定性判定留痕（`decision` / `suppressReason` / `channels` / `counts` / `remaining` / `ruleVersion` / `dedupeKey`）与配额快照，可直接映射事件属性；**未定义 MB 事件名**（T-2 未出） | 路由响应字段；`tests/db/notification-quota-route.test.ts` | **N/A（不判过，等 T-2）** |
| AC-11 分级与打扰预算 | RE-03 主 AC，本层回归 | 抑制顺序与原因不变；自定义窗口只替换「何时算静默」，档位/预算/冷却/合并仍走 `decideDelivery` | `tests/rules/alerts.test.ts`、`tests/rules/reminder-policy.test.ts`、`tests/rules/reminder-policy-quiet.test.ts`、`npm run acceptance` | **不回归** |
| AC-12 / AR-09 夜间不穿透 | 硬约束 | 缺省窗口与 RE-03 完全一致；AR-09（LA-3）在自定义窗口内同样只落库；白名单成员未改 | `tests/rules/night-penetration.test.ts`（未改，全绿）；`tests/rules/reminder-policy-quiet.test.ts` | **不回归** |
| AC-17 预算与设置不串号 | 依赖 RE-03 | 计数、去重键、槽位均带 `userId`；本层不新增跨用户查询 | `tests/db/notification-quota.test.ts`（两设备同用户共享、不同用户互不影响由 RE-03 用例覆盖） | **不回归**（无跨用户比较） |
| AC-18 副作用动作可撤销 | — | 不涉及五类副作用动作；免打扰设置属配置，撤销仍走 `profile` 历史回滚 | 未改 `side-effects.ts` | **N/A（QA-04 承接）** |
| AC-20a 无障碍 | — | 本分支无页面（FE-03） | — | **N/A（FE-03）** |
| AC-21 降级链路 | — | 不涉及模型/RAG 链路 | — | **N/A** |

## 7. 测试对照

| 验收点 | 测试 |
|---|---|
| 自定义免打扰边界（01:00–05:00、跨零点、23:30/07:00 缺省边界、左闭右开） | `tests/rules/reminder-policy-quiet.test.ts` §免打扰边界；`tests/db/notification-quota.test.ts` §自定义免打扰边界 |
| 关闭后立即恢复（起止相同）；重新打开恢复静默 | `tests/rules/reminder-policy-quiet.test.ts`；`tests/db/notification-quota.test.ts` §免打扰可恢复；路由用例 |
| 配额超限降级（每日 ≤2、low 档 1、LA-4 ≤1、`remaining=0`、`skipped`） | `tests/db/notification-quota.test.ts` §配额超限降级；`tests/db/notification-quota-route.test.ts` |
| 跨设备一致性（两设备并发同键 / 不同键 / 同一份余量 / `deviceId` 只回显） | `tests/db/notification-quota.test.ts` §跨设备一致性；`verify:pg` BE-08 检查 |
| 并发同键（服务层 10 并发、路由 6 并发、Postgres 双连接 6 并发） | `tests/db/notification-quota.test.ts`；`tests/db/notification-quota-route.test.ts`；`scripts/verify-postgres.ts` |
| 自定义窗口内夜间 LA-4 仍受白名单约束（AR-21 `not_penetrable`、急性可穿透、窗口外按日间） | `tests/rules/reminder-policy-quiet.test.ts`；`tests/db/notification-quota.test.ts`；路由用例 |
| 缺失一律 null（时间/计数/窗口/恢复时刻） | `tests/db/notification-quota.test.ts` §缺失一律 null；`tests/rules/reminder-policy-quiet.test.ts` |
| 无真实推送（`push=not_configured`、`actuallyPushed=false`、文案不声称已推送） | `tests/db/notification-quota.test.ts`；`tests/db/notification-quota-route.test.ts` |
| 非法入参 400 | `tests/db/notification-quota-route.test.ts` |
| 既有 policy 路由读自定义窗口且缺省不回归 | `tests/db/reminder-policy-route.test.ts`（未改，全绿） |

## 8. 待确认项（不替负责人拍板）

| # | 假设 | 现值 | 影响 | 说明 |
|---|---|---|---|---|
| C-1 | 「关闭免打扰」的表达方式 | `quietStart === quietEnd`（零长度） | 设置页交互与配置字段 | PRD `FR-PREP-08` 只要求可配置窗口，未定义关闭方式；若产品要求显式开关，需 FE-03 与 `profile/config` 同步加字段（本分支不擅自加） |
| C-2 | 自定义窗口长度是否设上限 | **不设上限**（沿用「<5 小时提示但不阻止」） | 过长窗口会压低非安全类触达 | 设上限属新增阈值，需运营 + 合规确认；LA-4 仍受白名单与每日 ≤1 约束 |
| C-3 | 次日顺延（U-2 / U-3） | 未实现 | LA-2 07:00–09:00 顺延、LA-3 次日置顶 + 一条推送 | 需 BE-02 / 调度承接；本分支只保证「窗口结束即恢复判定」 |
| C-4 | MB-1~10 事件名与属性 | 未定义（T-2） | AC-19 判定 | 本分支只输出可映射字段，不新增事件名 |
| C-5 | 时区归日 | 服务器本地时区（Asia/Shanghai） | 多时区用户 | 与 RE-03 R-5 一致，未关闭 |
| C-6 | 真实推送 / 跨设备推送一致 | 无通道、无多端登录 | 跨设备验收范围 | 按 R-8 如实标注，不声称已推送 |
| C-7 | LA-4「不可全关」与关闭免打扰的关系 | 关闭后 LA-4 按日间触达（更宽松，但每日 ≤1 不变） | 合规话术 | PRD §7.4 的「不可全关」指夜间安全提醒不可关闭；本实现未提供关闭 LA-4 的开关，关闭的是静默窗口 |

## 9. 门禁结果（本分支实测）

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量单测 | `npm test --script-shell=/bin/bash` | 169 文件 / 2417 用例全通过（基线 166 / 2379，新增 3 文件 / 38 用例） |
| 类型检查 | `npm run typecheck --script-shell=/bin/bash` | 通过 |
| AC 自测 | `npm run acceptance --script-shell=/bin/bash` | P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| 构建 | `npm run build --script-shell=/bin/bash` | 通过，`/api/reminders/quota` 在路由表（`.next/server/app/api/reminders/quota`） |
| Postgres 真机 | `npm run verify:pg --script-shell=/bin/bash` | 21/21 通过（含 BE-08 自定义窗口 02:00 silent / 05:00 恢复、两设备 6 并发同键只落 1 行） |

## 10. 限制与遗留

| # | 遗留 | 现状 | 处理建议 |
|---|---|---|---|
| R-1 | 自定义窗口的 `quiet` 只影响提醒频控 | 夜间极简时段（23:00–06:00，管回答长度）仍由 `night-window` 独立控制 | 两者语义不同，保持分离；若产品要求联动，单独立项 |
| R-2 | 设备标识不落库 | `deviceId` 只回显；无设备级状态表 | 若需按设备审计，需独立迁移（本任务不新增表） |
| R-3 | 抑制过程仍不落库 | `budget/cooldown/merge/intensity` 只在响应与配额快照可见 | 与 RE-03 R-3 一致；如需长期审计，需事件表（随 T-2 一起定） |
| R-4 | 跨设备验证为单进程双连接 | 不是多实例压测 | 生产以数据库唯一索引为准；需要时补多进程压测 |
| R-5 | 设置页未交付 | 只有接口，FE-03 才有强度/免打扰入口与「一键回默认」 | FE-03 直接复用本接口 `quiet` / `defaultPolicy` 字段 |
| R-6 | 自定义窗口下仍无「次日队列」 | 夜间 `recorded` 行只留痕，次日触达需再次请求判定 | 与 U-2/U-3 一并由 BE-02/调度承接 |
