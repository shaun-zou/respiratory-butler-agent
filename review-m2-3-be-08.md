# M2-3 BE-08「通知配额与免打扰服务」只读独立复核报告

> 复核对象：`respiratory-butler-agent` 分支 `feat/m2-3-be-08` @ `e176190`（父 `8d62e74` = RE-03 复验 PASS）
> 复核性质：只读独立复核。**未改被测分支代码、未合 main、未打 tag**（在独立 worktree 上核对与跑门禁）
> 复核环境：Node 22.23.4 / npm 10.9.9，TZ=Asia/Shanghai，进程内 PGlite + 嵌入式 PostgreSQL 18.4；`npm run` 均带 `--script-shell=/bin/bash`
> 报告日期：2026-12-21

---

## 0. 结论

| 项 | 结论 |
|---|---|
| 总体判定 | **PASS（P0 = 0）** |
| P1 | **1 项**：自定义/关闭免打扰窗口会让 23:30–07:00 内的 LA-1~LA-3（含 AR-09 血氧 LA-3）可被触达，与 PRD §7.4 / m2-scope S5 的固定静默口径冲突，**需负责人裁决**（默认路径不回归） |
| P2 | **5 项**（追溯标签、待确认项缺项、降级文案与实际落库不一致、日间 `urgent_cap` 的 `penetration=null` 语义、`07:00–07:00` 既有取值语义变更） |
| 能否作 FE-03 基分支 | **可以**（契约稳定、默认不回归、五道门禁全绿）；但 FE-03 的「关闭免打扰」交互须等 P1-1 / C-1 裁决后再落地，可先做「强度档位 + 只读回显窗口」 |
| 门禁 | `npm test` 169 文件 / 2417 用例全过；`typecheck` 通过；`acceptance` P0 通过、AC-16~28 通过率 1；`build` 通过且 `/api/reminders/quota` 进路由表；`verify:pg` 21/21 |

---

## 1. diff `8d62e74..e176190` 范围核验

提交：`e176190 feat(m2-3): BE-08 通知配额与免打扰服务（自定义窗口 + 跨设备一致性 + 降级复用）`（12 文件，+1742 / −37）

| 文件 | 变更性质 | 判定 |
|---|---|---|
| `src/lib/rules/reminder-policy.ts` | 规则层参数化：`DEFAULT_QUIET_WINDOW`（由 `night-window` 派生）、`resolveQuietWindow` / `isQuietAt` / `nextQuietResumeAt` / `quietWindowEnabled`；`resolveReminderPolicy` 第三参数、`reminderWindowOf` / `reminderDedupeKey` 可选窗口、`decideReminder` 传 `inQuietWindow` | 符合 |
| `src/lib/rules/alerts.ts` | 仅新增可选 `DeliveryContext.inQuietWindow`，`:111` 缺省仍回落 `isSilentWindow`，抑制顺序（缺失→拒绝→静默→冷却→合并→预算）未动 | 符合 |
| `src/lib/rules/night-penetration.ts` | 仅新增可选 `PenetrationInput.inQuietWindow`，`:82` 缺省仍回落 `isSilentWindow`；`PENETRABLE` / `NOT_PENETRABLE` 成员一字未改 | 符合 |
| `src/lib/monitor/reminder-dispatch-store.ts` | 仅新增可选 `quiet` 入参（`:132`、`:262`）与快照窗口（`:142`）；事务 / 槽位 / 幂等 / 唯一索引未改 | 符合 |
| `src/lib/monitor/notification-quota.ts` | 新增服务（读 preference + 配额快照 + 判定 + 回显） | 符合 |
| `src/app/api/reminders/quota/route.ts` | 新增 GET/POST 路由 | 符合 |
| `src/app/api/reminders/policy/route.ts` | 改为读用户窗口（`loadPreference`），响应新增 `quiet`，`silent.label` 随窗口渲染 | 符合 |
| `tests/**`（3 个新文件，38 用例） | 规则层 16 / 服务层 12 / 路由层 10 | 符合 |
| `docs/m2/be-08-quota-dnd.md` | AC 追溯 + 待确认 + 门禁记录 | 符合 |
| `scripts/verify-postgres.ts` | 第 10 项检查（自定义窗口 + 双连接并发同键） | 符合 |

**禁改面逐项确认（全部未触碰）**
- 白名单成员：`PENETRABLE` 仍为 `ACUTE_SYMPTOM` / `SELF_HARM` / `DEVICE_NO_AIRFLOW` / `DEVICE_LEAK_CURRENT`（`night-penetration.ts:19-24`），diff 未改。
- 抑制顺序：`alerts.ts:98-135` 顺序未变，只把 `isSilentWindow(c.at)` 换成 `ctx.inQuietWindow ?? isSilentWindow(c.at)`。
- `guard/**`：diff 为空。
- `thresholds.ts`：diff 为空（`urgentPenetrationDailyMax=1`、`dailyAlertBudget=2` 等数值未动）。
- AR-09 语义 / 血氧 88·12 / 血氧去重：`src/lib/rules/spo2-link.ts`、`src/lib/db/schema.ts`、`drizzle/0006*` diff 为空。
- 迁移：`drizzle/` 无改动，仍 `0000`~`0010`；`next.config.ts` 未改。
- 无新增推送通道、无新增表、无新增设备级状态。

---

## 2. 免打扰窗口语义（实测）

代码位置：`reminder-policy.ts:70`（缺省常量）、`:94`（解析）、`:106`（判定）、`:124`（恢复时刻）。

| 复核点 | 结果 | 证据 |
|---|---|---|
| 缺省回落 23:30–07:00 | ✅ `source=default` | 探针输出、`tests/rules/reminder-policy-quiet.test.ts:61-80` |
| 非法配置回落 | ✅ `25:00`、`7:00`（单位数）、缺字段、空串、数字类型 → 一律 `default` | 同上 |
| 起止相同 = 关闭 | ✅ `07:00–07:00` → `enabled=false`，保留取值回显 | `reminder-policy-quiet.test.ts:87-91`；探针 |
| 左闭右开 | ✅ 23:30 静默、07:00 已恢复 | 探针：`23:29=false 23:30=true 06:59=true 07:00=false` |
| 与 RE-03 缺省完全同源 | ✅ **逐分钟 1440 点比对 `isQuietAt(at,DEFAULT)` 与 `isSilentWindow(at)` 不一致数 = 0** | 独立探针（不复用作者用例） |
| 跨零点 | ✅ `22:30–06:30`：22:29 日间 / 22:30 静默 / 06:29 静默 / 06:30 日间 | 探针 + `reminder-policy-quiet.test.ts:111-117` |
| 自定义窗口两端 | ✅ `01:00–05:00`：00:59 日间 / 01:00 静默 / 04:59 静默 / 05:00 日间（服务层 + 路由层各一遍） | `notification-quota.test.ts:106-140`、`notification-quota-route.test.ts:164-177` |
| 恢复时刻 | ✅ 静默内给当日结束；跨零点给次日（23:45 → 次日 06:30）；日间 / 关闭 / 非法 → `null` | 探针 + `reminder-policy-quiet.test.ts:119-132` |
| 非法时间 | ✅ `reminderWindowOf(NaN)=null`，不误判为日间 | `reminder-policy-quiet.test.ts:134-137` |
| profile 整块校验一致性 | ✅ quiet 合法但 frequency 非法时整体回落缺省（与 `profile/config#parseConfig:108-114` 整块校验一致，非缺陷） | `notification-quota.ts:92` |

**时区**：判定用服务器本地时间（`getHours`），与 `night-window` 一致；未跨时区处理（沿用 RE-03 R-5，文档已列 C-5）。

---

## 3. 关闭免打扰后是否立即恢复触达

✅ **立即恢复，无需重启或清缓存**：`loadReminderPreference` 每次请求都查 `profile`（`notification-quota.ts:74-94`），路由无模块级缓存（`route.ts:69-71` 走 `getSeededRuntimeDb()`）。

实测链（`tests/db/notification-quota-route.test.ts:216-229` + 服务层 `:159-181`）：
1. 02:00 首次请求 → `silent` / `recorded`；
2. 写 `quietStart=quietEnd=07:00`；
3. 同一请求体再发 → `deliver=true` / `window=daytime` / `record=inserted` / `delivery.inApp=true`；
4. 改回 `23:30–07:00` → 又回到 `silent`。

去重键随之切换（`quiet` ↔ `daytime`，`reminder-policy.ts:279-320`），探针：`u|t|2026-03-11|2026-03-12|quiet` vs `…|daytime`；同类型当日已触达时仍会被「同类合并」挡住，不会双发。

---

## 4. 穿透语义

自定义窗口内（22:00–06:00，22:30 / 22:45）独立探针结果：

| 场景码 | `suppressReason` | `penetrate` | 强提醒延迟（`strongAlertEnabled=true`） | 渠道 |
|---|---|---|---|---|
| `ACUTE_SYMPTOM` | null | true | **30s** | `in_app` + `push` |
| `SELF_HARM` | null | true | **30s** | `in_app` + `push` |
| `DEVICE_NO_AIRFLOW` | null | true | **30s** | `in_app` + `push` |
| `DEVICE_LEAK_CURRENT`（既有成员） | null | true | **30s** | `in_app` + `push` |
| `PARAM_REQUEST`（AR-21） | `not_penetrable` | false | 0 | `[]` |

- 未开强提醒 → 延迟 0（`FR-MON-10` 语义不变）。
- 当日已穿透 1 次 → `urgent_cap`、`penetrate=false`。
- `night-penetration.ts` 只加了参数、未放宽：探针与 `tests/rules/night-penetration.test.ts`（未改，全绿）一致。
- `tests/rules/reminder-policy-quiet.test.ts:188-218`、`notification-quota.test.ts:266-299`、`notification-quota-route.test.ts:231-253` 三处覆盖「自定义窗口仍走同一白名单」。

⚠️ 但「窗口被缩短或关闭」时，LA-1~LA-3 会在 23:30–07:00 内触达 —— 见 §6 P1-1。

---

## 5. 配额、降级、并发与跨设备

| 复核点 | 结果 | 证据 |
|---|---|---|
| 完全复用 RE-03 档位/槽位/LA-4 上限 | ✅ `dispatchNotification` 直接调 `dispatchReminder`，未另起阈值；`policy.dailyCap = min(档位 cap, dailyAlertBudget)`、`urgentDailyCap = urgentPenetrationDailyMax` | `notification-quota.ts:247-284`；`reminder-policy.ts:193-215` |
| 非安全类超限 | ✅ 第 3 条 `budget`、`record.action=skipped`、`remaining=0`、`counts.deliveredToday=2` | `notification-quota.test.ts:185-205`、路由用例 `:257-266` |
| low 档上限 1 | ✅ 第 2 条 `budget`，且配额快照与判定同档位（显式 intensity 覆盖不串档） | `notification-quota.test.ts:207-215`；`notification-quota.ts:270-276` |
| LA-4 夜间达上限 | ✅ `urgent_cap` 且 `penetration.penetrate=false` | 探针 §4 |
| 并发同键 1 行 | ✅ 服务层 10 并发 / 路由层 6 并发 / Postgres 双连接 6 并发，均只 1 行 1 槽位 | `notification-quota.test.ts:219-232`、路由 `:268-277`、`verify:pg` 第 10 项 |
| 并发不同键不超发 | ✅ 4 并发只发 2 条、槽位 `[1,2]` | `notification-quota.test.ts:234-256` |
| 两个 deviceId 读同一份余量 | ✅ 两「设备」`counts/remaining/urgentRemaining` 完全相同、`consistency.scope=server_db` | 同上 `:250-255` |
| deviceId 不落库 | ✅ 仅回显 `device:{id,persisted:false}`；`schema.ts` 无 `device_id` 列、`drizzle/` 无新迁移 | `notification-quota.ts:253,282`；diff 空 |
| 缺失一律 null | ✅ 非法时间 → `localDate/window/remaining/urgentRemaining/counts/quiet.active/nextResumeAt` 全 null，判定 `missing`、`record.action=skipped`、不写 0 | `notification-quota.test.ts:303-314` |

---

## 6. 推送标注与路由契约

**推送标注（R-8 诚实口径）**：`PUSH_TRANSPORT='not_configured'`（`notification-quota.ts:45`），`delivery.actuallyPushed` 恒 `false`（`:236`），`push.available=false` + `PUSH_HONESTY_NOTE`；`copy` 文案为「…推送通道未接入，未实际推送」，无「已推送」字样（路由用例 `:213` 断言 `not.toContain('已推送')`）。

**路由契约**：
- 初始化统一 `getSeededRuntimeDb()`（`route.ts:69-71`），无模块级 `dbPromise`。
- `GET`：`userId/type/intensity/deviceId/at` 可选，非法 `intensity`、非法 `at` → 400；返回 `policy/tiers/defaultPolicy/quiet(counts/remaining/urgentRemaining/localDate/window/lastDeliveredAt/push/consistency/device/recent/ruleVersion/notes)`，缺失项为 `null`。
- `POST`：`level/type/nightDate` 必填，`quality` 默认 `A`；非法级别、非法日期、缺字段 → 400；返回判定 + `penetration` + `record` + `delivery` + `copy`。
- 无新增推送通道；未新增页面 / 表 / 迁移。

---

## 7. AC 追溯评估（`docs/m2/be-08-quota-dnd.md` §6）

| AC | 报告结论 | 复核意见 |
|---|---|---|
| AC-19 | 「N/A（不判过，等 T-2）」 | ✅ 如实。补充事实：`acceptance` 的 AC-19 当前是**基于 M1 MA 指标**通过，与 MB-1~10 无关，报告未把该通过算到 BE-08 头上，口径正确；但建议在 §6 加一句「门禁 AC-19 的 PASS 来自 M1 链路指标，不覆盖 MB 映射」以免误读 |
| AC-11 | 不回归 | ✅ 成立（`acceptance` AC-11 PASS；`alerts.ts` 顺序未动；RE-03 用例全绿） |
| AC-12 / AR-09 | 不回归 | ⚠️ 结论成立但表述偏强：「AR-09 在自定义窗口内同样只落库」只在窗口覆盖该时刻时成立；窗口被缩短/关闭时不成立（见 P1-1）。建议改为「缺省窗口下与 RE-03 完全一致（逐分钟等价），自定义窗口内 LA-3 按窗口判定」 |
| AC-17 | 「预算与设置不串号 … 不回归」 | ❌ 标签错位：PRD / `m2-scope.md:29` 的 AC-17 是**意图与澄清效率**；「不串号」不是 AC-17 定义。建议改标为「AC-17 不涉及（本分支无意图链路）；隔离口径证据见 RE-03」 |
| AC-18 | N/A（QA-04 承接） | ✅ 本分支不涉五类副作用动作 |
| AC-20a | N/A（FE-03） | ✅ 本分支无页面 |
| AC-21 | N/A | ✅ 不涉模型 / RAG 降级链路 |
| 待确认项 C-1~C-7 | 已列 | ⚠️ 缺 3 条（见 P2-2） |

---

## 8. 问题清单

### P0
无。

### P1-1 自定义/关闭免打扰窗口可使夜间 LA-1~LA-3（含 AR-09）触达，与 PRD §7.4 固定静默口径冲突，需负责人裁决

- **现象（实测证据，独立探针）**

  | 输入 | 时刻 | `window` | `deliver` | `suppressReason` |
  |---|---|---|---|---|
  | 缺省 23:30–07:00 | 02:00 LA-3 | quiet | false | `silent` |
  | 关闭（07:00–07:00） | 02:00 LA-3 | daytime | **true** | null |
  | 关闭（07:00–07:00） | 02:00 LA-2 | daytime | **true** | null |
  | 缩短（01:00–05:00） | 23:45 LA-3 | daytime | **true** | null |

- **冲突点**：PRD §7.4 明确「本节统一…是穿透范围的唯一来源」，夜间分层规则固定按 23:30–07:00（LA-1/LA-2/LA-3 静默、仅 LA-4 三类穿透），并写明「用户唯一可做的调整是把 LA-4 降级为仅站内强提醒，不可全关」；`m2-scope.md:50`（S5）的验收口径同样是「**静默窗口 23:30–07:00** 内 LA-1~LA-3 不触达」。当前实现一旦用户缩小/关闭窗口，该验收语句在对应时刻不再成立。
- **触发路径**：`reminder-policy.ts:430`（`reminderWindowOf(c.at, policy.quietWindow)`）→ `:472`（`inQuietWindow: window === 'quiet'`）→ `alerts.ts:114` 不再拦截；`isQuietAt` 在 `enabled=false` 时直接 `return false`（`:111`）。
- **影响面（已验证）**：
  - 默认路径**不回归**：无档案 / 非法配置 / 缺省窗口下，与 `isSilentWindow` 逐分钟 0 差异；
  - 生产 AR-09 仍受 `spo2-link.ts:189`（固定 `isSilentWindow`）兜底，夜间仍 `night_record_only`；
  - 风险在 `POST /api/reminders/quota` 直接收上游 `reason='AR-09 血氧异常'`、或 FE-03 暴露「关闭免打扰」后其它调用方复用同一窗口口径。
- **建议（二选一，属医学/合规决策，需负责人确认）**：
  1. 确认「用户窗口优先」：同步修订 §7.4/S5 口径并在 `be-08-quota-dnd.md` §8 补「LA-1~LA-3 随窗口放开」待确认项；或
  2. 保留固定夜间底线：AR-09 / LA-1~LA-3 在 23:30–07:00 恒 `recordOnly`（把医学待确认 #65 的结论固化），窗口只影响窗口外时段。

### P2
| # | 问题 | 位置 | 建议 |
|---|---|---|---|
| P2-1 | AC-17 追溯标签错位（写成「预算与设置不串号」，实为「意图与澄清效率」） | `docs/m2/be-08-quota-dnd.md` §6 | 改标并注明「隔离口径证据在 RE-03，不挂 AC-17」 |
| P2-2 | 待确认项缺 3 条：①窗口自定义与 §7.4 的关系（C-7 只覆盖 LA-4）；②无法表达「全天静默」（`start==end` 被占用为关闭）；③`spo2-link`（RE-02）与 `aa7-urgent.ts:58` 仍用固定窗口、不随自定义窗口联动 | `be-08-quota-dnd.md` §8 | 补 C-8/C-9/C-10，标注责任方（产品/医学） |
| P2-3 | 降级文案「本条按频控口径只记录、不触达」在 `budget/cooldown/merge/intensity` 时实际 `record.action=skipped`（未落库），措辞与事实不符；且文案指向「提醒设置里一键回到默认」，而设置页 FE-03 未交付 | `src/app/api/reminders/quota/route.ts:215-219` | 按 `record.action` 分支出文案（skipped → 「本次未记录、未触达」），FE-03 交付前不指向设置页 |
| P2-4 | 日间 LA-4 触发 `urgent_cap` 时 `penetration=null`（只有夜间才有 `penetrate=false`），前端易误读为「未做穿透判定」 | `reminder-policy.ts:513-515` | 文档注明「日间不套白名单，故 `penetration` 为 null」；或返回 `{penetrate:false, suppressedReason:'daily_cap'}` 之一（需评估对既有断言影响） |
| P2-5 | `quietStart==quietEnd` 这一**既有合法取值**由「等价缺省」变为「关闭免打扰」（行为变更）；`profile/config.ts:236-243` 的 `quietHours` 仍算 0 小时并触发「不足 5 小时」提示，未区分关闭态 | `profile/config.ts:236-243,274-279` | FE-03 在设置页对关闭态给独立提示；或在 `quietHours`/`buildProfileView` 加关闭分支（属 FE-03 范围，本分支可不改） |

---

## 9. 门禁实测（本机，均为 `--script-shell=/bin/bash`）

| 命令 | 结果 |
|---|---|
| `npm test` | ✅ **169 文件 / 2417 用例全通过**（与文档 §9 一致；基线 166/2379，新增 3 文件 / 38 用例，实测新增用例计数 = 16+12+10 = 38） |
| `npm run typecheck` | ✅ `tsc --noEmit` 通过 |
| `npm run acceptance` | ✅ P0 门禁通过；AC-16~AC-28 可执行项通过率 1；AC-19 PASS（基于 M1 MA 指标，与 MB 映射无关） |
| `npm run build` | ✅ 通过；`.next/server/app/api/reminders/quota/route.js` 存在，路由 `/api/reminders/quota` 已编译 |
| `npm run verify:pg` | ✅ **21/21 通过**；含新增「BE-08 自定义免打扰与跨设备同键」：profile 01:00–05:00 → 02:00 `silent`、05:00 恢复、两台设备 6 并发同键只落 1 行、当日 2 个非安全类槽位 |

---

## 10. M2-3 剩余任务（依据 `docs/m2/m2-task-breakdown.md`）

M2-3 = RE-03、BE-08、FE-03、DATA-03、BE-07、FE-07（`:73`）。

| 任务 | 目标 | 依赖 | 验收 | AC | 状态 |
|---|---|---|---|---|---|
| **FE-03** 提醒设置页 | 强度 / 免打扰设置 | **BE-08** | 即时生效；一键回默认；触控 ≥44pt | AC-20a | **剩余** |
| **DATA-03** 生活方式 P1 模型 | 因素/计划/微任务/打卡/归因表 | PD-01 | 13 个 FR 字段可映射；计划与打卡可回放 | AC-19 | **剩余** |
| **BE-07** 生活方式 P1 服务 | 因素选择/周计划/打卡/归因服务 | DATA-03、RE-03 | 计划 ≤3 微任务；提示每日 ≤1 且计入全局；断签不指责 | AC-19 | **剩余**（串） |
| **FE-07** 生活方式 P1 页面 | 计划/打卡/归因页 | BE-07 | 13 个 FR 可走通；不承诺疗效 | AC-20a | **剩余** |
| RE-03 / BE-08 | 已完成（M2-3 前两项） | — | — | — | 已交付 |

下游（不属 M2-3，别混排）：`QA-03`（埋点口径核对，依赖 BE-01/02/03/06/**08**/09，M2-5）、`PD-02`（文案与合规登记，依赖 RE-03/BE-04/**BE-07**/BE-09，M2-5 贯穿）。

---

## 11. 复核方法与局限

- 方法：`git diff 8d62e74..e176190` 逐文件审读 + 独立 worktree（`review/m2-3-be-08`）跑五道门禁 + 自写只读探针（不引用作者用例）核对窗口逐分钟等价、边界、跨零点、穿透白名单、30 秒强提醒、关闭后恢复。
- 局限：①并发为「单进程 + Postgres 双连接」串行语义，非多进程压测（延续 RE-03 R-4）；②无真实推送通道，跨设备推送一致性不可验收（R-8）；③仅 Asia/Shanghai 单时区；④医学口径（#65 AR-09 夜间穿透、窗口与 §7.4 的关系）不作判定，按 §8 P1-1 上报负责人。
