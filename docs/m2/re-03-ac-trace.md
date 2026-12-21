# RE-03 提醒强度与频控 · AC 追溯（M2-3 首项）

> 分支：`feat/m2-3-re-03`（基线 `fix/m2-2-seed-race` 的 `4a42eda`，即 M2-2 复验 PASS 点）
> 依据：`docs/m2/m2-task-breakdown.md` §2 RE-03（第 42 行）、`docs/m2/m2-scope.md` §2 S5 / §4 D-3、`docs/m2/m2-architecture-review.md` §2.2 与 §3.1、`docs/m0-closeout/02-threshold-register.md`、`docs/m0-closeout/03-ar-09-night-penetration.md`、`docs/m2/data-01-chronic-domain.md` §3
> 性质：规则引擎实现与验收留痕；**E-1/E-2/E-3 继续有效**，不代表 M2 通过，不安排灰度
> main 保持 `f309293`，本分支未合 main、未打 tag

## 1. 范围与边界

RE-03 目标（任务表原文）：输入「静默窗口 23:30–07:00、每日 ≤2 条」；输出「策略 + 配额算法」；验收「静默内 LA-1~LA-3 不触达；LA-4 每日 ≤1；可回默认」。

架构复核要求 RE-03 必须拆分（`m2-architecture-review.md` §2.2「M 保持，但必须拆」）。本分支交付**确定性策略与配额算法**，按拆分口径对应：

| 拆项 | 内容 | 本分支 |
|---|---|---|
| RE-03b 频控 / 免打扰 | 静默窗口内 LA-1~LA-3 只落库；非安全类每日 ≤2；LA-4 每日 ≤1；去重键与计数窗口 | **交付** |
| RE-03a 强度分档（基线部分） | 三档强度（少/默认/多）→ 准入级别、日上限、渠道；一键回默认 | **交付** |
| RE-03a 自适应状态机 | 忽略 2 次降一级、负反馈 1 次降级、连续 7 天达标升回（FR-MON-09） | **未实施**，见 §8 待确认 |
| `FR-CHR-05` 用药必达例外（D-07） | 不计日预算 / 不受合并冷却 / 静默不唤醒 | **未实施**，见 §8 待确认 |

明确不做：不改 `src/lib/guard/**` 判定语义；不改 `src/lib/rules/thresholds.ts` 任何数值与 provenance；不改 AR-09 夜间不穿透（23:30–07:00 只落库）、血氧 88 / 12、血氧联动去重；不做诊断结论与跨用户比较；不新增副作用动作、不改 AC-18 五类登记。

## 2. 实现文件

| 文件 | 作用 | 关键位置 |
|---|---|---|
| `src/lib/rules/reminder-policy.ts` | 确定性强度分档、窗口与去重键、触达决策（纯函数） | 分档表 `INTENSITY_TIERS` L63；策略解析 L118；一键回默认 L139；日期/窗口键 L144–L164；去重键 L186；决策 `decideReminder` L262 |
| `src/lib/monitor/reminder-dispatch-store.ts` | 当日计数、上次触达、配额快照、幂等落库 | `loadReminderCounts` L53；`loadLastDeliveredAt` L84；`loadReminderQuotaState` L119；`dispatchReminder` L195；复核读取 L308 |
| `src/lib/db/schema.ts` | 落库表与唯一去重索引 | `reminderDispatchRecords` L329；`reminder_dispatch_dedupe` L359 |
| `src/app/api/reminders/policy/route.ts` | 新路由（GET 策略/配额，POST 判定+落库） | `GET` L94；`POST` L138 |
| `drizzle/0008_reminder_dispatch.sql` | 独立迁移（只做加法） | 全文件 |
| `drizzle/rollback/0008_reminder_dispatch.down.sql` | 回滚脚本 | 全文件 |
| `drizzle/meta/_journal.json` | 追加 `idx=8` | L61–L67 |
| `scripts/verify-postgres.ts` | 真机迁移 / 夜间只落库 / 双连接并发 / 回滚演练 | RE-03 四项检查 |

路由初始化统一走 `getSeededRuntimeDb()`（`src/lib/db/runtime.ts#L61`），本任务未新增模块级 `dbPromise`。

## 3. 判定矩阵（唯一口径）

强度三档只改变「哪些级别允许主动打扰、非安全类日上限、渠道」，**不放宽 PRD 硬上限每日 ≤2**：

| 档位 | 准入最低级别 | 非安全类日上限 | 日间渠道 | 静默窗口内 LA-4 渠道 |
|---|---|---|---|---|
| `low` 少一些 | LA-3 | 1 | 站内 | 站内（FR-MON-08 允许的唯一降级） |
| `normal` 默认 | LA-2 | 2（min(2, `dailyAlertBudget`)） | 站内 + 推送 | 站内 + 推送 |
| `high` 多一些 | LA-1 | 2（同上，不放宽） | 站内 + 推送 | 站内 + 推送 |

LA-4 恒不受档位准入限制（安全类），每日上限取 `urgentPenetrationDailyMax = 1`（`thresholds.ts#L80`，未改数值）。

决策顺序（从严，`decideReminder` L262 起）：

1. 时间 / 去重键 / 三项计数任一缺失 → `missing`，只落库（不补 0）；
2. 数据质量 C/D、用户拒绝 → 复用 `decideDelivery`（AC-11 语义不变）；
3. 23:30–07:00 内 LA-1~LA-3 → `silent`，只落库（AR-09 同此口径）；
4. 低于档位准入级别的非安全类 → `intensity`，只落库；
5. LA-4 当日已达上限 → `urgent_cap`，只落库；
6. 冷却（48h）、同类合并、档位日上限 → 复用 `decideDelivery`（阈值对象为副本，不触碰全局注册表）。

## 4. 频控算法（可复核项）

| 项 | 口径 | 证据 |
|---|---|---|
| 计数窗口 | 本地日 `[00:00, 次日 00:00)`；跨日归零 | `reminderDayWindow` L153；`tests/db/reminder-dispatch.test.ts`「跨日归零」 |
| 计数来源 | `decision=delivered` 才计数；夜间 `recorded` 不计入日预算 | `loadReminderCounts` L53；同文件「夜间只落库」用例 |
| 去重键 | `userId|type|nightDate|localDate|window`，四段缺失即 `null` | `reminderDedupeKey` L186；单测「去重键缺任一段为 null」 |
| 幂等 | 同键已有记录 → `duplicate`，不重复计数、不重复触达 | `dispatchReminder` L195 的 existing 短路 + 唯一索引冲突分支 |
| 并发同键 | 唯一索引 `reminder_dispatch_dedupe` 兜底，10 并发只落 1 行 | `tests/db/reminder-dispatch.test.ts`；`verify:pg`「RE-03 并发」双连接 |
| 缺失 | 计数 / 键 / 窗口缺失一律 `null`，只落库 | 单测「缺失一律 null」；路由响应字段 |
| 落库范围 | 只落「已触达」与「夜间只落库」；预算/冷却/合并/档位抑制不落库（由 BE-08 承接） | `dispatchReminder` L195 的 `shouldPersist` |

## 5. 迁移、升级与回滚

- 前滚 `drizzle/0008_reminder_dispatch.sql`，迁移记录追加 `idx=8`；PGlite 与 Postgres 共用同一文件，**未改动 0000–0007**。
- 只做加法（新增 1 表 + 1 唯一索引 + 1 普通索引），旧镜像不认识新表可先回退应用。
- 回滚 `drizzle/rollback/0008_reminder_dispatch.down.sql`；演练命令：

```bash
npm run db:rollback --script-shell=/bin/bash -- \
  --file drizzle/rollback/0008_reminder_dispatch.down.sql --pglite --data-dir ./.pglite --reapply
```

- 限制与 DATA-01 一致：回滚不删除 drizzle 迁移记录，直接重启不会重跑 0008，需 `--reapply` 或按 `docs/staging-runbook.md` §6 快照恢复。

## 6. AC 追溯

| AC | 任务表口径 | 本分支贡献 | 证据 | 判定 |
|---|---|---|---|---|
| **AC-11** 分级与打扰预算 | RE-03 主 AC | 抑制基线仍由 `decideDelivery` 给出；新增档位准入、LA-4 上限、去重与计数，不改变既有抑制原因与顺序 | `tests/rules/alerts.test.ts`（未改，全绿）；`tests/rules/reminder-policy.test.ts`「与 decideDelivery 基线一致」逐项对齐 6 类抑制原因 | **不回归**（回归证据，非新判定） |
| **AC-18** 副作用动作可撤销 | 任务表标注 AC | 「可回默认」以固定策略对象提供（`defaultReminderPolicy`），任何请求都可取回默认值；不新增副作用动作、不改五类登记与 ≥24h 撤销窗口 | `tests/rules/reminder-policy.test.ts`「一键回默认」；`tests/db/reminder-policy-route.test.ts` GET 返回 `defaultPolicy`；`src/lib/agent/side-effects.ts` 未改动 | **部分贡献**（不判过；五类动作由 QA-04 演练） |
| **AC-19** 埋点与口径一致 | RE-03 测试门禁列 AC-18，本层不产生埋点 | 本层不定义事件名，只落 `ruleVersion` 与判定留痕，供 BE-08 生成事件；MB 映射仍待 T-2 | `reminderDispatchRecords.ruleVersion`；路由返回 `ruleVersion=v3` | **N/A（不判过）** |
| **AC-12 / AR-09** 夜间不穿透 | 硬约束 | 夜间 LA-1~LA-3 一律 `silent` 只落库，AR-09（LA-3）同此路径；`night-window.ts` 与 `templates.ts` 未改 | `tests/rules/reminder-policy.test.ts` 窗口边界 23:29 / 23:30 / 06:59 / 07:00；`tests/rules/night-penetration.test.ts` 未改且全绿 | **不回归** |
| **AC-17** 预算与设置不串号 | 依赖 RE-03 | 计数与去重键均带 `userId`，按用户隔离；单测覆盖不同用户互不影响 | `tests/db/reminder-dispatch.test.ts`「不同用户互不影响」 | **不回归**（无跨用户比较） |

## 7. 测试对照

| 验收点 | 测试 |
|---|---|
| 强度分档（三档准入 / 上限 / 渠道 / 回默认 / 非法值回退） | `tests/rules/reminder-policy.test.ts` §强度分档 |
| 频控上限（非安全 2 条、low 档 1 条、LA-4 ≤1、不占彼此预算） | 同上 §频控上限；`tests/db/reminder-dispatch.test.ts` §频控上限 |
| 窗口边界（23:29/23:30/06:59/07:00；夜间 LA-4 可穿透） | 同上 §静默窗口边界；路由用例 `silent.active` |
| 重复请求幂等（同键第 2 次起 duplicate，不重复计数） | `tests/db/reminder-dispatch.test.ts`、`tests/db/reminder-policy-route.test.ts` |
| 并发同键（进程内 10/5 并发、双连接 10 并发） | 同上；`scripts/verify-postgres.ts`「RE-03 并发」 |
| 夜间只落库（recorded、无渠道、不占日预算） | `tests/db/reminder-dispatch.test.ts`、路由用例、`verify:pg` |
| 缺失一律 null | `tests/rules/reminder-policy.test.ts` §缺失；`tests/db/reminder-dispatch.test.ts` §配额快照与缺失口径 |
| 迁移前滚 / 唯一索引 / 回滚重放 | `scripts/verify-postgres.ts`「RE-03 迁移」「RE-03 回滚演练」 |
| 真实路由初始化与入参校验 | `tests/db/reminder-policy-route.test.ts` |

## 8. 需 PD-01 确认的假设项

| # | 假设 | 现值 | 影响 | 说明 |
|---|---|---|---|---|
| A-1 | 静默窗口口径 | **23:30–07:00** | 夜间触达面 | 按 PRD §7.4 与既有 `night-window.ts`；架构复核提到的 D-3「23:00–06:00」与代码/PRD 冲突，本分支**未**采用 23:00–06:00（`m2-architecture-review.md` §2.2、§6.2 第 2 条） |
| A-2 | 强度三档语义 | low=LA-3 起 / 1 条 / 仅站内；normal=LA-2 起 / 2 条；high=LA-1 起 / 2 条 | 哪些提醒会主动触达 | PRD 只给「少/默认/多」与每日 ≤2，未给准入级别；本分支取工程最小口径，**待运营 + 合规确认** |
| A-3 | low 档 LA-4 降级 | 仅站内强标记，不推送 | 夜间安全触达形态 | 依据 FR-MON-08「用户可把 LA-4 降级为仅站内强提醒、不可全关」；未改 `decideDelivery` 的 LA-4 放行事实 |
| A-4 | LA-4 每日上限 | `urgentPenetrationDailyMax = 1` | 安全类穿透次数 | 沿用既有阈值，未新增数值；跨渠道同因合并仍由 BE-08 落事件侧处理 |
| A-5 | 冷却时长 | 沿用 `alertCooldownHours = 48`，不按档位调整 | 同类重复提醒 | 未引入新数值；档位只影响日上限与准入 |
| A-6 | 自适应状态机（忽略/负反馈/达标升回） | **未实施** | RE-03a 完整验收 | 需 PD-01 明确触发计数口径（忽略 2 次、负反馈 1 次、连续 7 天达标的判定源）后再做，避免把「用户行为」写成第二套阈值 |
| A-7 | 用药必达例外（D-07） | **未实施** | BE-04 用药提醒接入 | 属 RE-03b 显式排期项（`m2-architecture-review.md` §2.3、§3.1）；语义会改动 `alerts.ts` 预算，需单独任务 + AC-11 回归 |
| A-8 | 跨设备一致性（R-8） | 仅单用户 + 进程内库；无真实推送通道 | BE-08 验收 | 计数落库为跨请求一致，但跨设备/跨进程未能按 PRD 原样验收 |
| A-9 | 规则版本 | 沿用 `RULE_VERSION=v3` | 留痕 | 未改任何阈值数值与 provenance，按 `02-threshold-register.md` §3 不升版；新增策略模块不触碰 `ThresholdRegistry` |

以上 A-1~A-7 需在 PD-01 或对应任务（RE-03a/BE-08/BE-04）确认后再扩展；确认前本分支只作为确定性仿真依据，不作为 M2 通过结论。

## 9. 门禁结果（本分支实测）

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量单测 | `npm test --script-shell=/bin/bash` | 166 文件 / 2349 用例全通过 |
| 类型检查 | `npm run typecheck --script-shell=/bin/bash` | 通过（`tsc --noEmit` 无错误） |
| AC 自测 | `npm run acceptance --script-shell=/bin/bash` | P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| 构建 | `npm run build --script-shell=/bin/bash` | 通过，`/api/reminders/policy` 纳入路由表 |
| Postgres 真机 | `npm run verify:pg --script-shell=/bin/bash` | 19/19 通过（含 RE-03 迁移 / 夜间只落库 / 双连接并发 / 回滚演练） |

## 10. 限制与遗留

| # | 遗留 | 现状 | 处理建议 |
|---|---|---|---|
| P2-1 | 抑制过程不落库 | 预算/冷却/合并/档位抑制只回显给调用方，未落表 | BE-08 配额服务统一落 `alert_deliveries` 与埋点，保持本表只做触达计数 |
| P2-2 | 无真实推送通道 | 本层只产出渠道与形态 | BE-08 / FE-03 接入时按 `in_app` / `push` 枚举映射，禁止新增语音/震动/全屏 |
| P2-3 | 计数按本地时区日切 | 服务器本地时区（当前 Asia/Shanghai） | 多时区用户需按 `users.timezone` 归日，属 BE-08 范围 |
| P2-4 | 未接周报/摘要侧调用 | 本分支只提供规则与接口，未接入 `api/reports/morning` 与 `api/chat` | BE-08 按配额服务接入，接入时补 AC-11 回归与埋点 |
