# RE-03 提醒强度与频控 · AC 追溯（M2-3 首项，复核收口版）

> 分支：`feat/m2-3-re-03`（基线 `fix/m2-2-seed-race` 的 `4a42eda`，即 M2-2 复验 PASS 点）
> 依据：`docs/m2/m2-task-breakdown.md` §2 RE-03、`docs/m2/m2-scope.md` §2 S5 / §4 D-3、`docs/m2/m2-architecture-review.md` §2.2 与 §3.1、`docs/m0-closeout/02-threshold-register.md`、`docs/m0-closeout/03-ar-09-night-penetration.md`、`docs/m2/data-01-chronic-domain.md` §3
> 性质：规则引擎实现与验收留痕；**E-1/E-2/E-3 继续有效**，不代表 M2 通过，不安排灰度
> 版本：v2（2026-12-21 复核 P1-1/P1-2/P1-3 收口；main 保持 `f309293`，未合 main、未打 tag）

## 1. 范围与边界

RE-03 目标（任务表原文）：输入「静默窗口 23:30–07:00、每日 ≤2 条」；输出「策略 + 配额算法」；验收「静默内 LA-1~LA-3 不触达；LA-4 每日 ≤1；可回默认」。

架构复核要求 RE-03 必须拆分（`m2-architecture-review.md` §2.2）。本分支交付确定性策略、配额算法与落库：

| 拆项 | 内容 | 本分支 |
|---|---|---|
| RE-03b 频控 / 免打扰 | 静默窗口内 LA-1~LA-3 只落库；非安全类每日 ≤2；LA-4 每日 ≤1；去重键、计数窗口、配额槽位 | **交付** |
| RE-03b 夜间穿透白名单 | LA-4 是否穿透只看场景码，接 `decidePenetration`；AR-21/AR-16 等不穿透 | **交付（复核 P1-1）** |
| RE-03a 强度分档（基线部分） | 三档强度 → 准入级别、日上限、渠道；一键回默认 | **交付** |
| RE-03a 自适应状态机 | 忽略 2 次降一级、负反馈 1 次降级、连续 7 天达标升回（FR-MON-09） | **未完成**，见 §8 A-6 |
| `FR-CHR-05` 用药必达例外（D-07） | 不计日预算 / 不受合并冷却 / 静默不唤醒 | **未完成**，见 §8 A-7 |

明确不做：不改 `src/lib/guard/**` 判定语义；不改 `src/lib/rules/thresholds.ts` 任何数值与 provenance；不改 AR-09 夜间不穿透（LA-3 只落库）、血氧 88 / 12、血氧联动去重；不做诊断结论与跨用户比较；不新增副作用动作、不改 AC-18 五类登记。

## 2. 实现文件

| 文件 | 作用 | 关键位置 |
|---|---|---|
| `src/lib/rules/reminder-policy.ts` | 确定性强度分档、窗口与去重键（含分隔符转义）、穿透 reason 映射、触达决策 | 段转义 L48；分档表 L72；策略解析 L127；一键回默认 L148；去重键 L195；`penetrationReasonOf` L222；候选输入 L230；`decideReminder` L307 |
| `src/lib/monitor/reminder-dispatch-store.ts` | 当日计数、上次触达、配额快照、事务 + 槽位抢占、幂等落库、missing 留痕 | 落库动作枚举 L36；计数 L53；冷却 L84；配额快照 L119；`dispatchReminder` L203（事务内 `dispatchInTransaction`）；进程内串行队列 L213；槽位抢占 `claimQuotaSlot` L386 |
| `src/lib/db/schema.ts` | 落库表 + 配额槽位表与唯一索引 | `reminderDispatchRecords` L329；`reminderQuotaSlots` L372；`reminder_quota_slot_unique` L387 |
| `src/app/api/reminders/policy/route.ts` | 新路由（GET 策略/配额，POST 判定 + 落库） | `GET` L96；`POST` L142 |
| `drizzle/0008_reminder_dispatch.sql` | 落库表迁移（只做加法） | 全文件 |
| `drizzle/0009_reminder_quota_slots.sql` | 配额槽位表迁移（复核 P1-2） | 全文件 |
| `drizzle/rollback/0008_*.down.sql`、`0009_*.down.sql` | 回滚脚本 | 全文件 |
| `drizzle/meta/_journal.json` | 追加 `idx=8`、`idx=9` | L61–L75 |
| `scripts/verify-postgres.ts` | 真机迁移 / 夜间穿透 / 双连接不同键并发 / 回滚演练 | RE-03 四项检查 |

路由初始化统一走 `getSeededRuntimeDb()`（`src/lib/db/runtime.ts#L61`），本任务未新增模块级 `dbPromise`。

## 3. 判定矩阵与决策顺序

强度三档只改变「哪些级别允许主动打扰、非安全类日上限、渠道」，**不放宽 PRD 硬上限每日 ≤2**：

| 档位 | 准入最低级别 | 非安全类日上限 | 日间渠道 | 静默窗口内 LA-4 渠道 |
|---|---|---|---|---|
| `low` 少一些 | LA-3 | 1 | 站内 | 站内（FR-MON-08 允许的唯一降级） |
| `normal` 默认 | LA-2 | 2（min(2, `dailyAlertBudget`)） | 站内 + 推送 | 站内 + 推送 |
| `high` 多一些 | LA-1 | 2（同上，不放宽） | 站内 + 推送 | 站内 + 推送 |

LA-4 恒不受档位准入限制（安全类）；每日上限取 `urgentPenetrationDailyMax = 1`（`thresholds.ts#L80`，未改数值）。

`decideReminder` 实际顺序（注释与实现逐条对应，`reminder-policy.ts` L307 起）：

| # | 判定 | 结果 |
|---|---|---|
| 1 | 时间 / 去重键 / 三项计数任一缺失 | `missing`，只落库留痕（不补 0） |
| 2 | `decideDelivery`：质量 C/D | `missing` |
| 3 | 用户拒绝 | `rejected` |
| 4 | 静默窗口内 LA-1~LA-3 | `silent`（AR-09 同此口径） |
| 5 | 同类冷却 48h | `cooldown` |
| 6 | 同类当日已触达 | `merge` |
| 7 | 非安全类日上限（档位上限） | `budget` |
| 8 | 夜间 LA-4 → `decidePenetration` 白名单 | 未命中 → `not_penetrable`；达上限 → `urgent_cap`；命中 → 按 `allowedForms` 给渠道 + 强提醒延迟 |
| 9 | 档位准入（非安全类低于 `minLevel`） | `intensity` |
| 10 | 日间 LA-4 每日上限 | `urgent_cap` |

夜间 LA-4 穿透白名单（复核 P1-1）：

| 场景码（`penetrationReasonOf`） | 夜间行为 |
|---|---|
| `ACUTE_SYMPTOM` / `SELF_HARM` / `DEVICE_NO_AIRFLOW` | 穿透；形态仅通知 + 站内强标记；急性/自伤同时置 `raiseSecurityAlert` |
| `PARAM_REQUEST`（AR-21） | **不穿透** → `not_penetrable`，只落库到次日 |
| 其它（AR-16 等未知码 / 空） | **不穿透** → `not_penetrable`，不按级别猜 |

## 4. 频控与配额算法（可复核项）

| 项 | 口径 | 证据 |
|---|---|---|
| 计数窗口 | 本地日 `[00:00, 次日 00:00)`；跨日归零 | `reminderDayWindow`；`tests/db/reminder-dispatch.test.ts`「跨日归零」 |
| 计数来源 | 只统计 `decision=delivered`；`recorded`（夜间只落库）与 `missing`（缺失留痕）均不计入 | `loadReminderCounts` L53；「夜间只落库」「缺失即沉默但留痕」用例 |
| 去重键 | `userId|type|nightDate|localDate|window`，段内 `%` 与 `|` 转义（`%25` / `%7C`），四段缺失即 `null` | `escapeReminderKeySegment` L48、`reminderDedupeKey` L195；单测「分隔符转义」 |
| 幂等 | 同键已有记录 → `duplicate`，不重复计数、不重复触达 | `dispatchInTransaction` 的 existing 短路 + 唯一索引冲突分支 |
| **并发不同键配额（P1-2）** | 判定 / 槽位抢占 / 落库同一事务；非安全类槽位 1..`dailyCap`、LA-4 槽位 1..`urgentPenetrationDailyMax`，唯一索引 `reminder_quota_slot_unique` 决定胜负 | `claimQuotaSlot` L386；vitest「5 个不同 type 并发」；`verify:pg` 双连接「不同 type 并发」 |
| 并发同键 | 唯一索引 `reminder_dispatch_dedupe` 兜底；进程内再串行化（PGlite 单连接） | vitest 10/5 并发同键；`verify:pg`「10 并发同键」 |
| 缺失（P1-3） | 质量 C/D 等缺失 → `decision='missing'` 落库留痕、`channels=[]`、不占 delivered 配额；无时间键时不落库（无键可去重），响应 `localDate/window/dedupeKey=null` | `dispatchInTransaction` 的 `shouldPersist`；「数据缺失（quality C）」「时间缺失（无去重键）」用例 |
| 落库范围 | 只落 `delivered` / `recorded`（silent、not_penetrable）/ `missing`；预算/冷却/合并/档位抑制不落库（由 BE-08 承接） | 同上 |

## 5. 迁移、升级与回滚

- 前滚 `drizzle/0008_reminder_dispatch.sql`（表 `reminder_dispatch_records`）与 `drizzle/0009_reminder_quota_slots.sql`（表 `reminder_quota_slots`）；迁移记录追加 `idx=8/9`；PGlite 与 Postgres 共用同一文件，**未改动 0000–0007，也未改 0008 已建表的列**。
- 只做加法（新增 2 表 + 唯一索引 + 普通索引），旧镜像不认识新表可先回退应用。
- 回滚顺序 `0009 → 0008`：

```bash
npm run db:rollback --script-shell=/bin/bash -- \
  --file drizzle/rollback/0009_reminder_quota_slots.down.sql --pglite --data-dir ./.pglite --reapply
npm run db:rollback --script-shell=/bin/bash -- \
  --file drizzle/rollback/0008_reminder_dispatch.down.sql --pglite --data-dir ./.pglite
```

- 限制与 DATA-01 一致：回滚不删除 drizzle 迁移记录，直接重启不会重跑，需 `--reapply` 或按 `docs/staging-runbook.md` §6 快照恢复。

## 6. AC 追溯

| AC | 任务表口径 | 本分支贡献 | 证据 | 判定 |
|---|---|---|---|---|
| **AC-11** 分级与打扰预算 | RE-03 主 AC | 抑制基线仍由 `decideDelivery` 给出；新增穿透白名单、档位准入、LA-4 上限、去重与并发配额，不改变既有抑制原因与顺序 | `tests/rules/alerts.test.ts`（未改，全绿）；`tests/rules/reminder-policy.test.ts`「与 decideDelivery 基线一致」 | **不回归** |
| **AC-18** 副作用动作可撤销 | 任务表标注 AC | **不贡献**。本分支只提供偏好读取与固定默认策略（`defaultReminderPolicy`），不属于五类副作用动作，也不构成撤销凭据；设置类动作的确认/撤销由 QA-04 按五类登记演练 | `src/lib/agent/side-effects.ts` 未改动；`tests/agent/side-effects.test.ts` 全绿 | **N/A（由 QA-04 承接）** |
| **AC-19** 埋点与口径一致 | RE-03 测试门禁列 AC-18，本层不产生埋点 | 本层不定义事件名，只落 `ruleVersion` 与判定留痕（delivered/recorded/missing），供 BE-08 生成事件；MB 映射仍待 T-2 | `reminderDispatchRecords.ruleVersion`；路由返回 `ruleVersion=v3` | **N/A（不判过）** |
| **AC-12 / AR-09** 夜间不穿透 | 硬约束 | 夜间 LA-1~LA-3 一律 `silent` 只落库，AR-09（LA-3）同此路径；LA-4 走穿透白名单，AR-21 不穿透 | `tests/rules/night-penetration.test.ts` 未改且全绿；`tests/rules/reminder-policy.test.ts` §夜间 LA-4 穿透白名单 | **不回归** |
| **AC-17** 预算与设置不串号 | 依赖 RE-03 | 计数、去重键、配额槽位均带 `userId`，按用户隔离；单测覆盖不同用户互不影响 | `tests/db/reminder-dispatch.test.ts`「不同用户互不影响」 | **不回归**（无跨用户比较） |

## 7. 测试对照

| 验收点 | 测试 |
|---|---|
| 强度分档（三档准入 / 上限 / 渠道 / 回默认 / 非法值回退） | `tests/rules/reminder-policy.test.ts` §强度分档 |
| 频控上限（非安全 2 条、low 档 1 条、LA-4 ≤1、不占彼此预算） | 同上 §频控上限；`tests/db/reminder-dispatch.test.ts` §频控上限 |
| 窗口边界（23:29/23:30/06:59/07:00；夜间 LA-4 可穿透） | 同上 §静默窗口边界；路由用例 `silent.active` |
| **夜间 LA-4 白名单（P1-1）** | `tests/rules/reminder-policy.test.ts` §夜间 LA-4 穿透白名单（AR-21 02:00 `not_penetrable`、AR-16/未知不穿透、设备无气流可穿透、急性/自伤安全告警、达上限 urgent_cap、日间不受白名单约束）；`tests/db/*` 与路由用例 |
| **并发不同键配额（P1-2）** | `tests/db/reminder-dispatch.test.ts` §配额原子性（5 不同 type 并发 LA-2 只落 2、LA-4 只落 1、槽位唯一索引兜底、泄漏槽位不计入 delivered）；路由 5 并发同键；`verify:pg` 双连接不同 type 并发 |
| **缺失留痕（P1-3）** | `tests/db/reminder-dispatch.test.ts` §缺失即沉默但留痕（quality C/D → `decision='missing'`、不占配额、重放收敛、无时间键不落库）；路由 quality C 用例 |
| 重复请求幂等（同键第 2 次起 duplicate，不重复计数） | `tests/db/reminder-dispatch.test.ts`、`tests/db/reminder-policy-route.test.ts` |
| 并发同键（进程内 10/5 并发、双连接 10 并发） | 同上；`scripts/verify-postgres.ts`「RE-03 并发：10 并发同键」 |
| 夜间只落库（recorded、无渠道、不占日预算） | `tests/db/reminder-dispatch.test.ts`、路由用例、`verify:pg` |
| 缺失一律 null / 去重键转义 | `tests/rules/reminder-policy.test.ts` §缺失；§分隔符转义 |
| 迁移前滚 / 唯一索引 / 回滚重放（0009 → 0008） | `scripts/verify-postgres.ts`「RE-03 迁移」「RE-03 回滚演练」 |
| 真实路由初始化与入参校验 | `tests/db/reminder-policy-route.test.ts` |

## 8. 需 PD-01 确认的假设项

| # | 假设 | 现值 | 影响 | 说明 |
|---|---|---|---|---|
| A-1 | 静默窗口口径 | **23:30–07:00** | 夜间触达面 | 按 PRD §7.4 与既有 `night-window.ts`；架构复核提到的 D-3「23:00–06:00」与代码/PRD 冲突，本分支**未**采用 23:00–06:00 |
| A-2 | 强度三档语义 | low=LA-3 起 / 1 条 / 仅站内；normal=LA-2 起 / 2 条；high=LA-1 起 / 2 条 | 哪些提醒会主动触达 | PRD 只给「少/默认/多」与每日 ≤2，未给准入级别；本分支取工程最小口径，**待运营 + 合规确认** |
| A-3 | low 档 LA-4 降级 | 仅站内强标记，不推送 | 夜间安全触达形态 | 依据 FR-MON-08「用户可把 LA-4 降级为仅站内强提醒、不可全关」；未改 `decideDelivery` 的 LA-4 放行事实 |
| A-4 | LA-4 每日上限 | `urgentPenetrationDailyMax = 1` | 安全类穿透次数 | 沿用既有阈值，未新增数值；跨渠道同因合并仍由 BE-08 在事件侧处理 |
| A-5 | 冷却时长 | 沿用 `alertCooldownHours = 48`，不按档位调整 | 同类重复提醒 | 未引入新数值；档位只影响日上限与准入 |
| A-6 | 自适应状态机（忽略/负反馈/达标升回） | **未完成** | RE-03a 完整验收 | 需 PD-01 明确触发计数口径（忽略 2 次、负反馈 1 次、连续 7 天达标的判定源）后再做，避免把「用户行为」写成第二套阈值 |
| A-7 | 用药必达例外（D-07） | **未完成** | BE-04 用药提醒接入 | 属 RE-03b 显式排期项（`m2-architecture-review.md` §2.3、§3.1）；语义会改动 `alerts.ts` 预算，需单独任务 + AC-11 回归 |
| A-8 | 跨设备一致性（R-8） | 单用户 + 进程内库；无真实推送通道 | BE-08 验收 | 计数与槽位已落库，跨请求一致；跨设备/跨进程的推送一致性仍无法按 PRD 原样验收 |
| A-9 | 规则版本 | 沿用 `RULE_VERSION=v3` | 留痕 | 未改任何阈值数值与 provenance，按 `02-threshold-register.md` §3 不升版 |
| A-10 | **夜间穿透白名单** | 仅 `ACUTE_SYMPTOM` / `SELF_HARM` / `DEVICE_NO_AIRFLOW`（`DEVICE_LEAK_CURRENT` 保留在清单但当前无信号源） | 夜间 LA-4 是否唤醒 | 复用 `night-penetration.ts` 既有清单，未新增类别；AR-21/AR-16 明确不穿透。若医学改判，按 `03-ar-09-night-penetration.md` §4 重登记 |
| A-11 | **次日触达（不穿透后的出口）** | 夜间只落库，次日 07:00 后由摘要置顶；本层只保证「次日是另一个窗口、可正常触达」，不等价于已实现置顶 | AR-09 / LA-2 / LA-3 的次日可见性 | 置顶卡片、07:00–09:00 顺延与「一条推送」由 BE-08 / BE-02 承接（见 §9） |

## 9. 未完成项登记（承接 BE-08 / FE-03）

| # | 项 | 现状 | 承接 |
|---|---|---|---|
| U-1 | **自定义免打扰时段** | `profile.reminder.quiet{Start,End}` 可存可回滚，但频控判定固定按 23:30–07:00 全局静默，不读用户自定义窗口 | BE-08 打通「用户设置 → 判定窗口」；确认 D-3 后本层再改 `reminderWindowOf` 入参（需 AC-11 回归） |
| U-2 | **LA-2 次日 07:00–09:00 顺延触达** | 夜间 LA-2 只落库（`recorded`），次日何时发未实现 | BE-08 的次日队列 / 摘要置顶；本层只提供 `deferToMorning` 口径与窗口键 |
| U-3 | **LA-3 次日置顶 + 一条推送** | 夜间 LA-3 只落库；「置顶卡片 + 一条推送」未实现（AR-09 依赖 BE-02 已有晨间置顶） | BE-08 + BE-02；本层不新增推送通道 |
| U-4 | 真实推送通道 / 跨设备一致 | 只有渠道枚举（`in_app` / `push`） | BE-08 |
| U-5 | 提醒设置页（强度、免打扰、回默认入口） | 只有接口与 `defaultPolicy`，无页面 | FE-03 |

## 10. 门禁结果（本分支实测）

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量单测 | `npm test --script-shell=/bin/bash` | 166 文件 / 2366 用例全通过（含新增 P1-1/P1-2/P1-3 用例） |
| 类型检查 | `npm run typecheck --script-shell=/bin/bash` | 通过 |
| AC 自测 | `npm run acceptance --script-shell=/bin/bash` | P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| 构建 | `npm run build --script-shell=/bin/bash` | 通过，`/api/reminders/policy` 在路由表 |
| Postgres 真机 | `npm run verify:pg --script-shell=/bin/bash` | 20/20 通过（含 0008/0009 迁移、夜间穿透、双连接不同键并发、0009→0008 回滚） |

## 11. 限制与遗留

| # | 遗留 | 现状 | 处理建议 |
|---|---|---|---|
| P2-1 | 抑制过程不落库 | 预算/冷却/合并/档位/不穿透以外的抑制只回显，不落表 | BE-08 配额服务统一落 `alert_deliveries` 与埋点；本表只做触达/留痕计数 |
| P2-2 | `level` / `isSafety` / `reason` 可被调用方伪造 | 接口信任入参为上游规则输出，未做来源签名或服务端重算 | **BAS / BE-08 前置**：改用服务端按信号重算 `mapAlertLevel` + `penetrationReasonOf`，服务间调用加签名 |
| P2-3 | 计数按服务器本地时区日切 | 当前 Asia/Shanghai | 多时区用户需按 `users.timezone` 归日（BE-08） |
| P2-4 | 未接周报/摘要/对话主链路 | 本分支只提供规则与接口 | BE-08 接入时补 AC-11 回归与埋点 |
| P2-5 | 进程内串行队列只保证单进程 | PGlite 单连接；Postgres 多连接靠事务 + 唯一约束 | 生产多实例无需队列；如加队列须保持槽位唯一约束为准 |
