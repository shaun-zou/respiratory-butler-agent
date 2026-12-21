# M2-3 BE-08 复验报告（第二轮：夜间安全底线裁决落地）

> 复核对象：`feat/m2-3-be-08` @ `0028c19`（父 `e176190`，单提交）
> 首轮报告：[review-m2-3-be-08.md](review-m2-3-be-08.md)（PASS，1 项 P1 = 自定义/关闭窗口可放宽夜间静默）
> 复核性质：只读。**未改被测分支代码、未合 main、未打 tag**；在独立 worktree（`review/be08-r2`）跑全部门禁
> 环境：Node 22.23.4 / npm 10.9.9，TZ=Asia/Shanghai；`npm run` 均带 `--script-shell=/bin/bash`
> 日期：2026-12-21

---

## 0. 结论

| 项 | 结论 |
|---|---|
| 总体 | **PASS** |
| 剩余 P0 / P1 | **P0 = 0，P1 = 0**（首轮 P1-1 已按裁决修正并实测关闭） |
| 剩余 P2 | 2 项（文档措辞级，不影响验收） |
| 能否作 FE-03 基分支 | **可作 FE-03 基分支**（契约稳定、默认不回归、五道门禁全绿） |
| 门禁 | `npm test` 169 文件 / **2422 用例**全过；`typecheck` 通过；`acceptance` P0 通过（AC-16~28 通过率 1）；`build` 通过且路由在表；`verify:pg` **21/21** |
| 越界检查 | `e176190..0028c19` 仅 10 文件；未碰 `guard/**`、`thresholds.ts`、`night-window.ts`、`spo2-link`/88·12/血氧去重、`drizzle/**`；**PRD 未改** |

---

## 1. 改动范围（`e176190..0028c19`，10 文件，+514/−225）

| 文件 | 内容 | 判定 |
|---|---|---|
| `src/lib/rules/reminder-policy.ts` | 新增 `NIGHT_QUIET_WINDOW`（由 `night-window` 常量派生），`DEFAULT_QUIET_WINDOW` 改为它的别名；`isQuietAt` 改为「夜间 ∪ 自定义」并集；`nextQuietResumeAt` 改为按并集逐分钟求下一个非静默时刻；`policy.nightWindow` 回显；日间 `urgent_cap` 补 `penetration` | 符合裁决 |
| `src/lib/monitor/notification-quota.ts` | 快照 `quiet.night`；注释口径改为「只能加严」 | 符合 |
| `src/app/api/reminders/quota/route.ts` | `quietLabel` 按「夜间底线 / 自定义 / 是否等于夜间」分支；`NOTES` 改口径；`copy` 按 `record.recorded` 分流且不指向设置页 | 符合（P2 已修） |
| `src/app/api/reminders/policy/route.ts` | `quiet.night`；`silent.label` 写明夜间底线；`policy.nightWindow` 由 `policyPayload` 带出 | 符合 |
| `scripts/verify-postgres.ts` | BE-08 真机检查改为：01:00–05:00 的 02:00 与 **05:00 均 silent**、**关闭自定义后 02:30 仍 silent**、07:00 恢复 | 符合 |
| `tests/**`（3 文件改写） | 夜间底线 + 关闭自定义 + 日间自定义 + 并集恢复时刻 + 日间 `urgent_cap` penetration + `skipped` copy | 覆盖到位 |
| `docs/m2/be-08-quota-dnd.md` | 新增 **§0 裁决记录**；§3 有效静默矩阵；§5 copy 表；§6 AC 追溯改标签；§8 待确认扩到 C-1~C-11；§9 门禁 | 符合 |
| `docs/m2/re-03-ac-trace.md` | AC-17 行改为「用户隔离（RE-03 口径，**不对应 AC-17**）」 | 符合（P2 已修） |

**未触碰（逐项核对）**：`src/lib/guard/**`、`src/lib/rules/thresholds.ts`、`src/lib/rules/night-window.ts`、`src/lib/rules/spo2-link.ts`、`src/lib/db/**`、`drizzle/**`（仍 `0000`~`0010`，无新迁移）、`next.config.ts`、`PRD修订稿-V0.2.md` / `PRD-V1.3-*.docx`。

---

## 2. 夜间底线（独立探针，不复用作者用例）

`NIGHT_QUIET_WINDOW = {start:'23:30', end:'07:00'}`，`DEFAULT_QUIET_WINDOW` 指向同一对象。

| 复核点 | 实测结果 |
|---|---|
| 缺省与 RE-03 等价 | **逐分钟 1440 点比对 `isQuietAt(at, DEFAULT)` 与 `isSilentWindow(at)` 不一致数 = 0** |
| 关闭自定义 `07:00–07:00` | 23:29 `false` / 23:30 `true` / 02:00 `true` / 06:59 `true` / **07:00 `false`** / 10:00 `false` |
| 关闭自定义后 02:00 LA-2、LA-3 | `deliver=false`、`recordOnly=true`、`suppressReason=silent`、`channels=[]`（单元 + 服务 + 路由三层各有用例） |
| 自定义 `01:00–05:00` | 23:45 `quiet`、05:00 `quiet`（夜间底线）、06:59 `quiet`、07:00 `daytime` |
| 跨零点 `22:30–06:30` | 22:29 `daytime` / 22:30 `quiet` / 06:59 `quiet` / 07:00 `daytime`（并集到 07:00） |
| 恢复时刻 | 关闭自定义 02:00 → 当日 07:00；23:45 → 次日 07:00；`01:00–05:00` 的 05:00 仍在静默 → 恢复 07:00；日间 `13:00–14:00` 的 13:30 → 14:00 |
| 07:00 恢复 | 07:00 起 `daytime`、LA-2/LA-3 恢复触达（`verify:pg` 亦覆盖） |
| 去重键 | 夜间仍为 `…|quiet`（与 RE-03 一致），关闭自定义**不再**改变夜间键 |

> 首轮 P1 的两种表现（关闭自定义 02:00 触达、`01:00–05:00` 时 23:45 触达）在本轮**均已消失**。

---

## 3. LA-4 白名单与 30 秒强提醒

| 场景 | 关闭自定义 02:30 | 日间自定义 13:30 |
|---|---|---|
| `PARAM_REQUEST`（AR-21） | `not_penetrable` / `penetrate=false` / 延迟 0 | `not_penetrable` / `penetrate=false` / 延迟 0 |
| `ACUTE_SYMPTOM` | 穿透 / 延迟 **30s** | 穿透 / 延迟 **30s** |
| `SELF_HARM` | 穿透 / 延迟 **30s** | 穿透 / 延迟 **30s** |
| `DEVICE_NO_AIRFLOW` | 穿透 / 延迟 **30s** | 穿透 / 延迟 **30s** |

- 未开强提醒 → 延迟 0（`FR-MON-10` 语义不变）；`night-penetration.ts` 本轮**未改**（白名单成员与 `STRONG_ALERT_DELAY_SECONDS` 原样）。
- **日间 `urgent_cap` 已不再是 `null`**：返回 `{penetrate:false, suppressedReason:'daily_cap', allowedForms:[], strongAlertDelaySeconds:0, raiseSecurityAlert:true}`（急性场景），实测通过（P2-4 已修）。
- 备注（已文档化，非缺陷）：日间自定义窗口同样套白名单，故 `13:30` 的 AR-21 会 `not_penetrable`；这是「只能加严」的必然结果，`be-08-quota-dnd.md` §3 已列 13:30 行说明。

---

## 4. 回显与文档

| 复核点 | 结果 |
|---|---|
| `policy.nightWindow` | ✅ `resolveReminderPolicy` 返回 `nightWindow`；`policy` / `policyPayload` 原样带出（两个路由的 `policy` 字段均含） |
| quota `quiet.night` | ✅ 服务快照 `notification-quota.ts` 的 `quiet.night`；路由 spread 后返回；路由测试断言 `night:{start:'23:30',end:'07:00'}`；`verify:pg` 亦断言 |
| `silent.label` / `quietLabel` | ✅ 区分「自定义等于夜间」「自定义加严」「自定义未设置（夜间仍静默）」「判定时刻缺失」四种；不再出现「免打扰已关闭」误导 |
| `docs/m2/be-08-quota-dnd.md` §0 裁决记录 | ✅ 在位：夜间底线、只能加严、关闭自定义不解除、不含夜间的自定义、日间自定义、LA-4 不变、PRD 同步留 M2-5 |
| PRD 未改 | ✅ diff 不含任何 PRD 文件 |

---

## 5. P2 修正核对

| 首轮 P2 | 本轮状态 | 证据 |
|---|---|---|
| AC-17 标签错位 | ✅ 已纠正：`be-08-quota-dnd.md` §6 与 `re-03-ac-trace.md` §6 均改为「用户隔离（**不对应 AC-17**）」并注明 AC-17 = 意图与澄清效率 | 文档 diff |
| `copy` 在 `skipped` 时仍写「只记录」、指向未交付设置页 | ✅ 已修：按 `record.recorded` 分三支；`skipped` 文案为「未触达，也未落库」；三支均不再提「提醒设置」；路由测试断言 `not.toContain('只记录')`、`not.toContain('设置')` | `route.ts` `copy`；测试 `:278-285` |
| C-1 / C-3 / C-9 / C-10 登记 | ✅ 全部登记（C-1 窗口与 §7.4/**M2-5 同步**；C-3 全天静默；C-9 `quietHours` 0 小时提示；C-10 spo2-link/AA-7 不联动），并保留 C-2/C-4~C-8/C-11 | `be-08-quota-dnd.md` §8 |
| 日间 `urgent_cap` `penetration=null` | ✅ 已修为 `penetrate=false / daily_cap` | 探针 §3 |
| `07:00–07:00` 语义变更提示 | ✅ C-9 登记，明确「需 FE-03 处理，本分支不改 `profile/config`」 | §8 |

---

## 6. 剩余问题（均为 P2，文档措辞级）

| # | 问题 | 位置 | 建议 |
|---|---|---|---|
| P2-1 | C-3「**无法表达**全天静默」与实现不符：实测 `07:00–23:59` 与夜间并集即**覆盖全天 1440 分钟**（`isQuietAt` 恒 true，`nextResumeAt=null`）。缺的是「显式全天开关」，不是表达能力 | `be-08-quota-dnd.md` §8 C-3 | 改为「无显式『全天静默』开关；`07:00–23:59` 可近似全天，但语义不直观，建议 FE-03 用显式开关」 |
| P2-2 | C-2 标题仍写「『关闭免打扰』的表达方式」，与本轮「关闭的是自定义时段、夜间底线不解除」不一致；`nextResumeAt=null` 时 `quietLabel` 回落到「免打扰结束后恢复触达」，在全天静默场景下措辞含糊 | `be-08-quota-dnd.md` §8 C-2；`quota/route.ts` `quietLabel` | 改标题为「关闭自定义时段」；全天静默时把恢复文案改为「当前无自动恢复时刻（全天静默）」 |

> 两项都不影响默认路径、不影响门禁、不影响 FE-03 契约；可在 FE-03 动工时顺带修正。

---

## 7. 门禁实测

| 命令 | 结果 |
|---|---|
| `npm test` | ✅ **169 文件 / 2422 用例全过**（与 §9 记载一致；较 `e176190` 的 2417 增加 5） |
| `npm run typecheck` | ✅ 通过 |
| `npm run acceptance` | ✅ P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| `npm run build` | ✅ 通过；`.next/server/app/api/reminders/quota/route.js` 存在 |
| `npm run verify:pg` | ✅ **21/21**：BE-08 项实测「01:00–05:00 的 02:00 与 05:00 均 silent；关闭自定义的 02:30 silent；07:00 恢复；两台设备 6 并发同键只落 1 行」 |

各门禁均带 `--script-shell=/bin/bash`。

---

## 8. 副本与清理

- 复核在独立 worktree `review/be08-r2`（`0028c19`）完成，未修改被测分支、未合并、未打 tag。
- 主工作区仍在原分支（非 detached），`main` 仍为 `f309293`；仅保留两份复核报告（未提交）。

---

## 9. 结论

夜间安全底线已按裁决落地且实测成立：**有效静默 = 固定 23:30–07:00 ∪ 自定义（只能加严）**，关闭自定义与「不含夜间的自定义」均不再放宽夜间静默；LA-4 白名单、30 秒强提醒、日间上限语义、配额/跨设备/推送诚实标注均未回归；AC 追溯标签与 `copy` 口径已按上一轮意见修正，PRD 未改。

**PASS —— 可作 FE-03 基分支。**
