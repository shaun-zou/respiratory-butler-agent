# M2-3 FE-03 提醒设置页 · AC 追溯

> 分支：`feat/m2-3-fe-03`（从 `feat/m2-3-be-08` 的 `0028c19`（BE-08 复验 PASS）切；main 保持 `f309293`，未合 main、未打 tag）
> 依据：`docs/m2/m2-task-breakdown.md#L44`（FE-03）、`#L57`（QA-04）、`#L73`（M2-3 门禁）、`docs/m2/m2-scope.md#L50`（S5 / D-3）、
> `docs/m2/m2-architecture-review.md#L89`（FE-03 可行性）、`docs/m2/be-08-quota-dnd.md` §0 裁决记录与 §8 C-1/C-3/C-9/C-10、
> `docs/m2/re-03-ac-trace.md` §9 U-5 / U-6、§11 R-1 / R-4
> 性质：前端页面与交互交付，不改判定、不改接口、不发真实推送；**E-1 / E-2 / E-3 继续有效**，不代表 M2 通过，不安排灰度

## 1. 范围与边界

任务表原文：输入 BE-08；输出「强度 / 免打扰设置」；验收「即时生效；一键回默认；触控 ≥44pt」；AC-20a。

| 类别 | 内容 |
|---|---|
| 页面 | 新增 `/settings/reminders`（FE-03 提醒设置页）；`/settings/profile` 的「提醒策略」块保留摘要与回滚，修改入口跳转到本页 |
| 能力 | 强度三档（low/normal/high）切换；自定义免打扰起止；关闭自定义；一键回默认；保存后重新读取接口并按新设置判定 |
| 数据 | `GET /api/reminders/quota`（BE-08 配额 + 有效静默）、`GET /api/reminders/policy`（RE-03 规则回显）、`POST /api/profile`（既有配置落库，BE-08 读同一份 profile） |
| 夜间底线 | 23:30–07:00 内 LA-1~LA-3 恒只落库；自定义只能加严；关闭自定义只关闭「自定义时段」，界面显式说明「不等于关闭全部静默」 |
| C-9 | 关闭态（`quietStart === quietEnd`）不再出现「不足 5 小时」；自定义 <5 小时时保留 PRD 提示，同时说明夜间仍静默、按并集计算，避免提示打架 |
| C-3 | 如实说明当前无法表达「全天静默」：起止相同 = 关闭自定义，不是全天不打扰 |
| 不做 | 不改 `/api/reminders/*` 契约与口径；不改 `guard/**`、`thresholds.ts`、`decideDelivery` / `decidePenetration`；不新增推送、不新增表/迁移；不做自适应强度状态机（A-6）、用药必达（A-7）、强提醒开关（U-6，待产品确认） |
| 文案 | 无诊断、无因果推断、无跨用户比较；不出现「已关闭所有静默」「已推送」 |

### 1.1 与架构复核「无新页面」的差异说明

`m2-architecture-review.md#L89` 建议在 `/settings/profile` 内增强、不新建页面。实际实现为**独立页 + 原页入口**，原因：

1. 原「提醒策略」块把免打扰与频率混在一次「修改 / 回填理由 / 回滚」流程里，直接扩成强度 + 窗口 + 回默认会与「上一版」语义缠绕；
2. 原块会对 `07:00–07:00` 算出 0 小时并提示「不足 5 小时」（C-9 的冲突来源）；若保留两处编辑入口，同一条设置会出现两套互相矛盾的提示；
3. 独立页可把「当前生效 / 夜间底线 / 强度 / 自定义 / 保存」拆开，且仍复用 `/api/profile` 的版本记录与回滚。

原页「提醒策略」块改为摘要 + 「打开提醒设置」入口，避免双入口；回滚仍在原页可用。

## 2. 页面结构（用户能看懂的话）

| 区块 | 内容 | 关键约束 |
|---|---|---|
| 当前生效 | 强度、每日上限、有效免打扰窗口、夜间底线、剩余条数、判定时刻、恢复时刻、规则回显 | 数值全部来自接口；`null` 显示「暂无数据」，不写 0 |
| 夜间安全底线（不可关闭） | 23:30–07:00 除紧急情况外只记录、不响铃、不推送；自定义只能加严；紧急情况三类每日最多穿透 1 次 | 独立高亮卡片，关闭自定义时仍然显示 |
| 提醒强度 | 三档按钮（少一些 / 默认 / 多一些），说明取自接口 `tiers`（每日上限、渠道） | `aria-pressed`；焦点态沿用全局 `:focus-visible`；每项 ≥44pt |
| 自定义免打扰 | 开关 + 起止时间；关闭态只说明「取消自定义加严」 | 关闭时不显示输入框；关闭态不出现「不足 5 小时」 |
| 校验说明 | 关闭 / 与夜间重合 / 自定义 <5 小时 / 起止相同 / 非法时间 / 全天静默 | 单一入口 `reviewQuietDraft`，同一时刻只给一套自洽说明 |
| 保存 | 变更理由（必填，沿用 PG-12 版本记录）+ 「保存并立即生效」+「一键回默认」 | 保存后重新 GET 两个接口，摘要立即更新 |
| 诚实说明 | 无真实推送、跨设备以服务端数据库为准、不做跨用户比较 | 原文来自 BE-08 `push.note` / `consistency.note` |

## 3. 交互与即时生效

| 动作 | 写入 | 生效验证 |
|---|---|---|
| 切强度 | `profile.reminder.frequency = low/normal/high` | 保存后 `GET /api/reminders/quota` 的 `policy.intensity`、`policy.dailyCap` 同步变化 |
| 开自定义 + 起止 | `quietStart / quietEnd` | `quiet.enabled=true`、`quiet.active`、`nextResumeAt` 同步 |
| 关闭自定义 | `quietStart = quietEnd = 07:00`（零长度，BE-08 口径） | `quiet.enabled=false`；夜间 `quiet.active=true` 仍成立，日间立即恢复 |
| 起止相同（仍开启） | **阻止保存** | 提示「相同表示关闭自定义时段」，引导用开关关闭，不写 0 小时 |
| 一键回默认 | `frequency=normal`、`quiet=23:30–07:00`，理由自动记录 | 保存后摘要为「强度 默认 · 每日最多 2 条」，夜间仍静默 |
| 保存后 | 不需要重启 | 页面重新读取 BE-08 / RE-03 接口；`data-testid="fe03-at"` 的判定时刻随请求更新 |

## 4. 数据与缺失口径

| 字段 | 来源 | 缺失展示 |
|---|---|---|
| `policy.intensity / dailyCap` | BE-08 `GET /api/reminders/quota` | 页面不渲染（加载失败走降级态） |
| `quiet.active / nextResumeAt / label` | BE-08 | `active=null` → 「暂无数据（判定时刻缺失）」；`nextResumeAt=null` → 不显示恢复行 |
| `counts / remaining / urgentRemaining` | BE-08 | `null` → 「暂无数据」，**不显示 0** |
| `silent.label` | RE-03 `GET /api/reminders/policy` | 接口失败 → 「规则回显（RE-03）：暂无数据」，不阻塞主页面 |
| `tiers` | BE-08 | 空 → 「暂无数据（接口未返回档位表）」 |

## 5. AC 追溯

| AC | 任务表口径 | 本分支贡献 | 证据 | 判定 |
|---|---|---|---|---|
| **AC-20a** 无障碍基础项 | FE-03 主 AC | 相对字号（全 rem token）、对比度沿用既有令牌、所有可点元素 ≥44pt、320 宽与 1.5 倍字号不横向溢出、`active` 与全局 `:focus-visible` 到位 | `tests/ui/fe-03-reminder-settings.test.ts`；`checkA11y()`；`docs/m2/fe-03/screenshots/320-night-default.png`、`320-1.5x-night-default.png`、`browser-checks.json`（scrollWidth=clientWidth=320） | **本页证据齐**（跨页汇签仍归 QA-04） |
| **AC-18** 副作用动作可撤销 | 任务表把 FE-03 列为输入之一 | **仅部分证据**：设置属配置，一键回默认走 `/api/profile` 版本记录，原页可回滚；**不是**五类副作用动作的确认/撤销演练，不冒充已确认副作用 | `tests/profile/config.test.ts`（回滚保留）；页面「一键回默认」交互；`browser-checks.json` 的 `restored-default` | **部分证据（AC-18 仍由 QA-04 承接）** |
| AC-11 分级与打扰预算 | RE-03 主 AC，本层回归 | 页面不改判定，只读取展示；强度与配额数值来自接口 | `npm test`（`alerts` / `reminder-policy` 未改，全绿）；`npm run acceptance` | **不回归** |
| AC-12 / AR-09 夜间不穿透 | 硬约束 | 夜间 23:30–07:00 仍静默（含关闭自定义）；页面显式说明，不提供放宽入口 | `tests/rules/reminder-policy-quiet.test.ts`（未改，全绿）；`api-fixtures.json` 的 `custom-off` / `01:00–05:00`；`verify:pg` BE-08 | **不回归** |
| AC-19 埋点与口径一致 | 任务表未把本页列为主 AC | 本页不发事件、不新增事件名；只展示接口已有判定字段 | 代码未新增 track 调用；T-2 未出 | **N/A（不判过）** |
| AC-16 性能 | — | 未做性能声明 | — | **N/A** |

## 6. 测试对照

| 验收点 | 测试 |
|---|---|
| 关闭自定义：不提示「不足 5 小时」、说明夜间仍在、写入 07:00–07:00 | `tests/profile/reminder-settings.test.ts` §关闭自定义；`tests/ui/fe-03-reminder-settings.test.ts` §C-9 |
| 自定义 <5 小时：保留提示 + 夜间仍静默 + 并集时长（4h / 7.5h / 11.5h / 8.5h） | 同上 §自定义不足 5 小时 |
| 起止相同（开启态）阻止保存、不写 0 小时 | 同上 §起止相同与夜间重合；UI 组件的 disabled 断言 |
| 夜间底线文案、紧急情况穿透、无「已推送」 | `tests/ui/fe-03-reminder-settings.test.ts` §夜间安全底线 |
| 全天静默如实说明 | `tests/profile/reminder-settings.test.ts` §缺失与全天；UI 组件 |
| `null` → 「暂无数据」，不显示 0 | 同上；UI 组件 `counts` 全 null 用例 |
| 强度三档 `aria-pressed`、每日上限、一键回默认入口 | UI 组件 §强度三档与回默认入口 |
| 页面接线（quota / policy / profile）、无第二套编辑入口、无固定 px 宽度 | UI 文件 §页面接线与无障碍静态门禁 |
| `07:00–07:00` 在 `/settings/profile` 的摘要与提示自洽 | `tests/profile/config.test.ts` 新增关闭态用例 |

## 7. 证据清单

### 7.1 真实浏览器（生产构建 `next start`，真实接口，无 mock）

| 截图 | 场景 | 关键数值（与 `browser-checks.json` 内 `api` 快照一致） |
|---|---|---|
| `docs/m2/fe-03/screenshots/390-night-default.png` | 390 宽，`?at=2026-12-21T23:45:00+08:00` | `quiet.active=true`，`nextResumeAt=07:00`，强度默认 / 每日 2 条 |
| `docs/m2/fe-03/screenshots/320-night-default.png` | 320 宽，同一时刻 | 同上；`scrollWidth=clientWidth=320`，无溢出 |
| `docs/m2/fe-03/screenshots/320-1.5x-night-default.png` | 320 宽 + 根字号 150% | 同上；无横向溢出，按钮整行、输入未挤出 |
| `docs/m2/fe-03/screenshots/390-intensity-low-saved.png` | 390 宽，17:00，切「少一些」并保存 | `policy.intensity=low`、`dailyCap=1`，摘要即时变「每日最多 1 条」 |
| `docs/m2/fe-03/screenshots/390-custom-2h-saved.png` | 390 宽，17:00，自定义 16:00–18:00 并保存 | `quiet.active=true`，`nextResumeAt=18:00`，`quiet.label` 与截图一致；提示「不足 5 小时…不会缩短夜间」 |
| `docs/m2/fe-03/screenshots/390-custom-off-saved.png` | 390 宽，17:00，关闭自定义并保存 | `quiet {start:07:00,end:07:00,enabled:false,active:false}`；文案「不是『关闭全部静默』」 |
| `docs/m2/fe-03/screenshots/390-night-custom-off.png` | 390 宽，23:45，关闭自定义后 | `enabled=false` 但 `active=true`；证明夜间底线未被关闭 |
| `docs/m2/fe-03/screenshots/390-restored-default.png` | 390 宽，23:45，一键回默认 | `policy.intensity=normal`、`dailyCap=2`、`quiet=23:30–07:00`、`active=true` |

- 断言与 DOM 快照：`docs/m2/fe-03/evidence/browser-checks.json`（23 项断言全过；控制台仅有 `/favicon.ico` 404，已在 `fatalErrors` 中单列，不影响页面）。
- 生成脚本：`scripts/fe-03-screenshots.mjs`（CDP 驱动本机 Chrome；`?at=` 只固定只读 GET 的判定时刻，不是 mock）。

### 7.2 真实接口夹具

- `docs/m2/fe-03/evidence/api-fixtures.json`，生成脚本 `scripts/fe-03-evidence.ts`：
  - 自定义 `01:00–05:00`：23:45 / 02:00 / 05:00 均 `active=true`，07:00 `active=false`；
  - 关闭自定义 `07:00–07:00`：02:30 `active=true`，13:30 `active=false`；
  - 日间 `13:00–14:00`：13:30 `active=true`，14:00 `active=false`；
  - 夜间 LA-3 `23:45`：`deliver=false`、`recordOnly=true`、`suppressReason=silent`、`channels=[]`、`decision=recorded`，当日非安全类剩余仍为 2；
  - 收尾恢复默认 `normal / 23:30–07:00`。
- 该夹具只调用真实接口，不 mock；未修改任何阈值、判定或接口字段。

## 8. 门禁结果（本分支实测）

| 门禁 | 命令 | 结果 |
|---|---|---|
| 全量单测 | `npm test --script-shell=/bin/bash` | 171 文件 / **2453 用例**全通过（基线 169/2422，新增 2 文件 31 用例） |
| 类型检查 | `npm run typecheck --script-shell=/bin/bash` | 通过 |
| AC 自测 | `npm run acceptance --script-shell=/bin/bash` | P0 门禁通过；AC-16~AC-28 可执行项通过率 1；AC-20a ✅ |
| 构建 | `npm run build --script-shell=/bin/bash` | 通过，`/settings/reminders` 在路由表 |
| Postgres 真机 | `npm run verify:pg --script-shell=/bin/bash` | 21/21 通过（含 BE-08 自定义免打扰与关闭自定义后夜间仍 silent） |
| 浏览器证据 | `node scripts/fe-03-screenshots.mjs` | 8 张截图 / 23 项断言通过 |
| 接口夹具 | `npx tsx scripts/fe-03-evidence.ts` | 11 项断言通过 |

## 9. 待确认项（不替负责人拍板）

| # | 事项 | 现值 | 影响 | 说明 |
|---|---|---|---|---|
| 1 | PRD §7.4 / S5 与「夜间 ∪ 自定义」的措辞 | 实现按 BE-08 §0 裁决（只能加严） | 产品文档一致性 | 按 BE-08 C-1，PRD 同步留 **M2-5**，本分支不改产品文档 |
| 2 | 「关闭免打扰」的表达 | `quietStart === quietEnd`（07:00–07:00），无显式 `enabled` 字段 | 设置页交互 | 按 BE-08 C-2；若产品要显式开关，需 `profile/config` 加字段并评估迁移，本分支不擅自加 |
| 3 | 全天静默 | **不支持**，页面已如实说明 | 极端偏好 | 按 BE-08 C-3；若产品需要，需新增字段并重新评估与夜间底线的关系 |
| 4 | 自定义窗口上限 | 不设上限；<5 小时只提示 | 过长窗口压低触达 | 按 BE-08 C-4，属新阈值，需运营 + 合规确认 |
| 5 | 强提醒开关（U-6）与默认值 | 页面未提供开关；接口默认 `false`（0 秒） | FR-MON-10 设置入口 | 不在 FE-03 验收列；需产品确认新用户默认是否开启后再做，避免擅自改默认 |
| 6 | 新页 `/settings/reminders` vs 架构复核「无新页面」 | 独立页 + 原页入口 | 页面清单 | 理由见 §1.1；若产品要求页面清单不变，可回退为原页内嵌，但需同时处理 C-9 双入口冲突 |
| 7 | `?at=` 证据模式 | 仅前端把带时区的 ISO 转发给两个只读 GET | 生产暴露面 | 用于固定夜间/日间截图；如不希望生产保留，可在 FE-03 收口时移除（不影响保存与判定） |
| 8 | 真实推送 / 跨设备推送一致 | 无通道；页面原文回显 `push.note` | 验收范围 | 按 BE-08 C-8 / R-8，不声称已推送 |
| 9 | spo2-link / AA-7 联动 | 未联动 | 跨模块 | 按 BE-08 C-10，不在本页假装联动 |

## 10. 限制与遗留

| # | 遗留 | 现状 | 处理建议 |
|---|---|---|---|
| R-1 | 计数的时区归日仍按服务器本地日 | 与 RE-03 R-5 一致 | 多时区用户需按 `users.timezone` 归日，单独任务 |
| R-2 | 页面只展示当日剩余，不展示历史触达明细 | BE-08 `recent` 未在页面展开 | 若产品要求审计视图，另开 FE 任务 |
| R-3 | 一键回默认未做二次确认 | 配置类动作，版本记录可回滚 | 若 QA-04 将「设置」纳入副作用动作，再补确认/撤销口径；本分支不冒充 AC-18 已过 |
| R-4 | 浏览器证据为单机 Chrome CDP | 非真机读屏、非多端 | 真机与读屏仍由 QA-04 / E-1 承接 |
| R-5 | 保存依赖 `/api/profile` 的必填理由 | 沿用 PG-12 版本记录 | 若产品希望「改强度无需填理由」，需调整 profile 契约，属跨模块变更 |
