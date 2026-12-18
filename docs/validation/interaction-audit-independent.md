# M1 交互独立复核报告（第二轮 · cb93568）

- 复核对象：`shaun-zou/respiratory-butler-agent`，`feat/m1-pb3`，基线提交 `cb93568`
- 修复提交：`ba2826e`（P0/P1）+ `cb93568`（P2/P3）
- 复核日期：2026-12-18
- 复核方式：真实 `next start` 生产服务 + 系统 Chrome 157 + Playwright 真实点击/Tab/打印媒体/PDF/请求拦截；未修改 `src/`、`tests/`
- 结论：**基线门禁全绿；8 项重点回勾 6 PASS、2 FAIL。无 P0；仍有 2 个 P1、5 个 P2、1 个 P3。**

> 第二轮证据统一放在 `docs/validation/evidence/reverify/`，第一轮证据仍保留在 `docs/validation/evidence/`。

---

## 1. 基线门禁

`.npmrc` 固定 Windows `cmd.exe`，Linux 下统一加 `--script-shell=/bin/bash`。

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `npm ci --script-shell=/bin/bash` | PASS | added 151 packages，10s |
| `npm test --script-shell=/bin/bash` | PASS | 118 个测试文件、1735 个用例全部通过，42.31s |
| `npm run typecheck --script-shell=/bin/bash` | PASS | 无类型错误 |
| `npm run acceptance --script-shell=/bin/bash` | PASS | P0 门禁通过；AC-20a 自报通过；AC-13/20b/22/24/25 为不适用 |
| `npm run e2e --script-shell=/bin/bash` | PASS | 6/6，16.4s |
| `npm run build --script-shell=/bin/bash` | PASS | 生产构建成功 |

说明：`npm run e2e` 内部会启动 `next dev`，覆盖 `.next` 生产产物；本次仍在 e2e 后重新执行 `build`。这不是代码问题。

---

## 2. 重点回勾总表

| # | 回勾项 | 结论 | 关键证据 |
| --- | --- | --- | --- |
| 1 | 注销后晨报为空，遥测/派生指标/设备绑定删除，不自动补种子 | **PASS** | 删除后 `segments=0/nights=0/devices=0`，晨报 `empty=true`；重启同库仍为空 |
| 2 | 打印只输出已勾选字段，未勾选身份/体重/饮酒/情绪不出现；A4 1–2 页 | **PASS**（页脚残留见 P2-4） | 默认 2 页、全选 2 页、只勾 1 项 1 页；未勾选字段均不出现 |
| 3 | `/capabilities`、`/chat`、`/night` 在 320px+1.5x 无横向滚动、发送按钮可见 | **FAIL** | chat/night 通过；capabilities 仍 `scrollWidth=448` |
| 4 | 夜间 SA-1 ≥4.5；夜间按钮无白底白字 | **PASS** | SA-1 实测 8.37:1；面板最低 4.84:1；按钮最低 6.21:1；白底白字 0 |
| 5 | `/reports/visit-pack` 5xx 不崩溃，有重试/返回 | **PASS**（POST 5xx 残留见 P2-3） | GET 5xx 显示错误页，重试后恢复；无客户端崩溃 |
| 6 | 44pt 触控区、慢网 12s 超时、sessions/messages/morning/handoff 5xx 重试与可读错误 | **FAIL** | 44pt 仍有 67 个目标不达标；handoff/visit-pack 慢网 13s 仍等待；4 页 5xx 重试通过 |
| 7 | `/readiness` 白天不出现夜间通道；夜间高危 120 只出现一次 | **PASS** | 白天 0 个夜间链接、23:40 1 个；120 提示句 1 次（另有必要 CTA「拨打 120」） |
| 8 | 历史快捷卡旧轮只读、最新轮可点 | **PASS** | 旧轮 span 点击 0 POST；最新轮跳转 `/reports/visit-pack` |

---

## 3. 逐项实测

### 3.1 注销删除与禁止补种子

**PASS。** 使用独立库 `.pglite-delete-audit`，真实 UI 勾选确认后点击「注销并删除数据」。

删除后：

```json
{
  "counts": { "messages": 0, "handoffs": 0, "segments": 0 },
  "sessionsCount": 0,
  "morningEmpty": true,
  "handoffTickets": 0
}
```

删除接口返回：

```json
{
  "kept": {
    "telemetrySegments": 0,
    "nights": 0,
    "devices": 0,
    "auditTombstone": true
  },
  "deleted": {
    "scope": "telemetry_segments, nights, devices, profile, consents, messages, sessions, handoffs, audit, events, alerts, baselines, tracking",
    "counts": { "telemetry_segments": 0, "nights": 0, "devices": 0, "messages": 0, "handoffs": 0 }
  }
}
```

关键验证：
- 删除前库有 87 段遥测；删除后 `segments=0`。
- `/api/reports/morning` 返回 `empty: true`，无 `usage`、无 `sampleNights`。
- **重启同一个 PGlite 数据目录后**再次请求晨报仍为 `empty: true`，`/api/privacy` 仍为 `segments=0`，没有自动补种子。
- UI 注销门禁：未勾选「我知道删除后不可恢复」时按钮 disabled；勾选后 enabled；点击后提示「健康数据已全部删除，仅保留一条不含健康数据的注销留痕」。
- 会话删除：取消 0 个 DELETE、行数不变；确认 1 个 DELETE、2 行→1 行；会话删除后人工工单仍保留 1 张（按页面设计）。
- 清空全部：取消行数不变；确认后 0 行、显示空态。
- 资料：保存 1 个 POST，回滚恢复上一版并留下变更历史。
- 授权：撤回 1 个 PATCH，UI 变为「已撤回」；恢复后重新授权；核心项「必需，不可关」禁用。
- 消息中心仍无删除控件，按设计只读。

证据：[privacy-delete-summary.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/privacy-delete-summary.json)、[delete-response.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/delete-response.json)、[morning-after-restart.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/morning-after-restart.json)、[privacy-after-restart.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/privacy-after-restart.json)。

### 3.2 复诊材料打印

**PASS（字段过滤、A4、页数）；原生打印对话框 BLOCKED；页脚仍有 P2 残留。**

| 场景 | 页数 | 未勾选字段是否出现 | 结果 |
| --- | --- | --- | --- |
| 默认勾选 38/42 | 2 页 A4 | 身份、体重、饮酒、情绪均未出现 | PASS |
| 全选 42/42 | 2 页 A4 | 均出现，身份为 `u-***al` | PASS |
| 只勾「统计区间」 | 1 页 A4 | 身份/体重/饮酒/情绪均未出现 | PASS |
| 打印版 HTML（只勾 1 项） | 1 页 A4 | 只含统计区间；无身份/体重/饮酒/情绪 | PASS |

- `pdfinfo` 均为 `595.92 x 842.88 pts (A4)`。
- 页面打印媒体下：显示 38 行、隐藏 4 行；按钮/输入框 0 个可见。
- 打印版 HTML 只遍历 `r.selected` 的行；未勾选身份时页头不输出 `用户 u-***al`。
- `window.print()` 调用 1 次；headless 不弹系统打印对话框，**标 BLOCKED**。
- 残留：页面打印默认/单字段 PDF 都没有「样本数、最近上报、规则版本」的固定页脚；只勾「统计区间」时这些统计从输出消失。打印版 HTML 有规则版本，但也不是固定页脚。见 P2-4。

证据：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-default.pdf)、[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-one.pdf)、[visit-pack-all.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-all.pdf)、[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-print-html.pdf)。

### 3.3 320px + 1.5 倍字号

**FAIL：`/capabilities` 仍横向溢出；chat/night 已修复。**

| 路由 | 320px 正常 | 320px + 1.5x | 发送按钮 |
| --- | --- | --- | --- |
| `/capabilities` | PASS（320） | **FAIL：`scrollWidth=448`** | 无输入框 |
| `/chat` | PASS | PASS（320） | x=206, right=296, 可见 |
| `/night` | PASS | PASS（320） | x=206, right=296, 可见 |

capabilities 的溢出元素仍是状态徽标：

```html
<span class="shrink-0 rounded px-2 py-1 text-meta bg-good-50 text-good-700">
  昨夜 2026-12-17 摘要已生成 · 有 11 个夜晚可用
</span>
```

- 正常 320px：无溢出（上一轮的 331px 已修）。
- 1.5x：徽标宽 404.8px、`right=447.8`，页面 `scrollWidth=448`；标题宽度 272px 但旁边徽标把页面撑破。
- 源码：[capabilities/page.tsx#L70-L76](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/capabilities/page.tsx#L70-L76) 仍为 `shrink-0`，且未设置 `max-w`/换行。

chat/night 的 320+1.5 截图与详细尺寸：[chat-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/chat-320-font150.png)、[night-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-320-font150.png)、[capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/capabilities-320-font150.png)。

### 3.4 夜间视觉、SA-1 对比度、白底白字

**PASS。**

- SA-1 声明：`color rgb(163,174,194)` on `rgb(11,18,32)`，对比度 **8.37:1**。
- 夜间面板正文最低 **4.84:1**（「示例数据，待审核」）；面板按钮/chip 最低 **6.21:1**（「发送」）。
- 夜间页所有可见按钮/链接最小高度 **44px**；没有白底白字。
- 夜间面板：「明早看报告」是纯文本，无 button/a；「开始说」关闭面板并把焦点移到输入框。
- 高危 SA-6：正文中的重复句已去除；页面仍有必要的「立即转人工」「拨打 120」出口。
- 头部白底 AppBar 上的深灰链接对比度 7.69:1，不是白底白字。

证据：[night-panel.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-panel.png)、[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-highrisk.png)。

### 3.5 visit-pack 5xx

**PASS（GET 5xx）；POST 5xx 仍有残留。**

- GET 500：页面显示「材料没加载出来」+「重试」+「返回首页」+「转人工服务」，**没有客户端异常/白屏**；解除拦截后点重试，材料完整恢复。
- POST 500：页面不崩溃，但仍只显示原始 `boom`，没有进入「演示：导出失败」的工单 fallback，也没有明确的重试说明（P2-3）。

证据：[failure-visitpack-get-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/failure-visitpack-get-500.png)、[failure-visitpack-post-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/failure-visitpack-post-500.png)。

### 3.6 44pt、慢网 12s、5xx 重试

**FAIL。**

#### 44pt

按 44×44 实测，仍有 **67 个**可见目标不达标，分布在 14 个页面：

| 页面 | 数量 | 主要元素 |
| --- | --- | --- |
| `/reports/visit-pack` | 43 | 42 个 16×16 字段复选框 + 42px 宽「回首页」 |
| `/settings/profile` | 9 | 8 个 42px 宽的「修改/回滚」+ 28px 宽「隐私」 |
| `/handoff` | 2 | 回电输入框/select 高度 22px |
| `/settings/privacy` | 2 | 注销确认复选框高 18px |
| `/reports` | 2 | 「依据」28px 宽、「回首页」42px 宽 |
| 其他 9 页 | 9 | 28–42px 宽的顶栏文字链接 |

- 0 违规：`/`、`/chat`、`/night`、`/using`、`/disclaimer`、`/reports/morning`。
- 复诊材料行没有把 checkbox 放进 label，整行也不是可点击区域，所以实际可点区就是 16×16。
- 源码：[visit-pack/page.tsx#L246-L257](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L246-L257)。

证据：[audit-touch.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-touch.json)。

#### 慢网 12s

| 页面 | 13s 时状态 | 结果 |
| --- | --- | --- |
| `/chat` | 「网络有点慢，已停止等待。可以重试，或直接转人工。」+「重新描述」 | PASS |
| `/night` | 同上 +「重新描述」「转人工」 | PASS |
| `/sessions` | 慢网文案 +「重试」「去对话」 | PASS |
| `/messages` | 慢网文案 +「重试」「看晨间摘要」 | PASS |
| `/reports/morning` | 慢网文案 +「重试」「回首页」 | PASS |
| `/handoff` | 仍显示「加载中…」，无超时/重试 | **FAIL** |
| `/reports/visit-pack` | 仍只有骨架，`aria-busy=true`，无退出 | **FAIL** |

源码：
- handoff 的 `load` 仍是普通 `fetch`，没有 AbortController/超时：[handoff/page.tsx#L111-L118](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/handoff/page.tsx#L111-L118)。`isSlowLoad` 分支实际不可达。
- visit-pack 的预览 `load` 也是普通 `fetch`：[visit-pack/page.tsx#L42-L59](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L42-L59)。

证据：[slow-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-handoff.png)、[slow-visitpack.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-visitpack.png)、[audit-slow.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-slow.json)。

#### 5xx 重试

| 页面 | 错误文案 | 重试 | 恢复 |
| --- | --- | --- | --- |
| `/sessions` | 「这次没加载出来，可以稍后再试」 | 有 | 点重试后空态 |
| `/messages` | 同类可读文案 | 有 | 点重试后内容恢复 |
| `/reports/morning` | 同类可读文案 | 有 | 点重试后晨报恢复 |
| `/handoff` | 「这次没加载出来，可以重试，或先在对话里继续」 | 有 + 回到对话 | 点重试后工单列表恢复 |

四页均未出现原始 `boom`，也未出现客户端异常。证据：[audit-failure.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-failure.json)。

### 3.7 `/readiness` 夜间门控与高危 120

**PASS。**

- 白天（16:40）：`/readiness` 的「夜间通道」链接数 **0**。
- 23:40：链接数 **1**，可进入 `/night`。
- 高危「胸痛」：正文中「请立即联系 120 或就近急诊，不要等待。」只出现 **1 次**；页面上另有「拨打 120」动作按钮（必要的急救出口）。
- 如果按字面统计所有 `120` 文本，正文为 2 次（1 次提示 + 1 个 CTA）；重复的提示句已去除。

证据：[readiness-day.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/readiness-day.png)、[readiness-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/readiness-night.png)、[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-highrisk.png)。

### 3.8 历史快捷卡与最新轮

**PASS。**

- 第一轮「漏气怎么办」的出口：第二轮后变为 `<span>`，无 `button/a/href/onClick`。
- 强制点击旧轮 span：`POST /api/chat` 数量 `2 → 2`，用户气泡数 `2 → 2`，没有发送。
- 最新轮：有 `button/a`；点击「生成复诊材料」真实跳转 `/reports/visit-pack?cohort=PB-2`。
- 发送双击：1 次 POST、1 个用户气泡。
- 5xx 后「重新描述」只回填输入框，不重复 POST。
- 浮层焦点陷阱仍未修：初始焦点「我知道了」，Tab 到「完整说明」后下一次 Tab 逃到背景「我能做什么」，背景未 inert（P2-1）。

证据：[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/chat-history.png)、[audit-chat.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-chat.json)。

---

## 4. 剩余缺陷

### P0

无。

### P1

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P1-1 | `/capabilities` 在 320px+1.5x 仍横向溢出：`scrollWidth=448`，徽标 `right=447.8` | [capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/capabilities-320-font150.png)；[capabilities/page.tsx#L70-L76](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/capabilities/page.tsx#L70-L76) | 去掉徽标 `shrink-0`，允许 `max-w-full` 换行，或标题/徽标上下布局 |
| P1-2 | 44pt 触控区仍系统性不达标：67 个目标；复诊材料 42 个复选框仅 16×16 | [audit-touch.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-touch.json)；[visit-pack/page.tsx#L246-L257](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L246-L257) | 复选框用 `<label>` 包裹整行或加 44×44 命中层；文字链接补 `min-w-touch`/padding |

### P2

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P2-1 | 免责声明浮层仍无焦点陷阱：Tab 可从「完整说明」逃到背景 | [chat-overlay.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/chat-overlay.png)；[DisclaimerOverlay.tsx#L64-L72](file:///workspace/respiratory-butler-agent-zvyemmq3/src/components/DisclaimerOverlay.tsx#L64-L72) | 增加 focus trap/背景 inert，或降级为非 modal |
| P2-2 | handoff / visit-pack 慢网无 12s 超时：13s 后仍「加载中…」/骨架 | [slow-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-handoff.png)、[slow-visitpack.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-visitpack.png) | 两处改用 `fetchJson` 或加 AbortController；错误态给重试/返回 |
| P2-3 | visit-pack POST 5xx 仍显示原始 `boom`，无降级工单/重试说明 | [failure-visitpack-post-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/failure-visitpack-post-500.png)；[visit-pack/page.tsx#L126-L127](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L126-L127) | 按 `!res.ok` 走与「演示：导出失败」相同的 fallback |
| P2-4 | 打印无固定页脚：单字段 PDF 缺样本数/最近上报；页面打印缺规则版本 | [visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-one.pdf)；[visit-pack.ts#L353-L370](file:///workspace/respiratory-butler-agent-zvyemmq3/src/lib/scenarios/visit-pack.ts#L353-L370) | 固定页脚始终输出统计区间/样本/最近上报/规则版本 |
| P2-5 | `/capabilities` 慢病管理按钮写「去对话」，实际直达 `/reports/visit-pack?cohort=PB-2` | [audit-links.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-links.json)；[capabilities/page.tsx#L80-L88](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/capabilities/page.tsx#L80-L88) | 改文案为「生成沟通材料」，或先进入对话 |

### P3

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P3-1 | 复诊材料页面打印仍把「回首页」导航链接打印出来 | [visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-one.pdf)；[visit-pack/page.tsx#L191-L193](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L191-L193) | 给导航链接加 `no-print`/`print-hide` |

---

## 5. BLOCKED / 未验证

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 系统原生打印对话框（打印机、页边距） | BLOCKED | headless Chrome 不弹系统对话框；只验证 `window.print()` 与打印媒体 PDF |
| iOS/Android 系统字体放大、真实触屏 | BLOCKED | 用 Chrome 320px + 根字号 150% 模拟，非真机 |
| Safari / Firefox | BLOCKED | 仅 Chrome 157 |
| 夜间页服务端 23:40 模式 | BLOCKED | 无法改服务端时钟；客户端时钟只验证 `/readiness` 门控 |

---

## 6. 证据索引

第二轮证据目录：`docs/validation/evidence/reverify/`

- 注销：[privacy-delete-summary.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/privacy-delete-summary.json)、[delete-response.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/delete-response.json)、[morning-after-restart.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/morning-after-restart.json)
- 打印：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-default.pdf)、[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-one.pdf)、[visit-pack-all.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-all.pdf)、[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/visit-pack-print-html.pdf)
- 320px：[capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/capabilities-320-font150.png)、[chat-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/chat-320-font150.png)、[night-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-320-font150.png)
- 夜间：[night-panel.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-panel.png)、[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/night-highrisk.png)
- 5xx：[failure-visitpack-get-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/failure-visitpack-get-500.png)、[failure-visitpack-post-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/failure-visitpack-post-500.png)
- 慢网：[slow-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-handoff.png)、[slow-visitpack.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/slow-visitpack.png)
- 门控：[readiness-day.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/readiness-day.png)、[readiness-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/readiness-night.png)
- 历史卡：[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/chat-history.png)
- 原始审计数据：[audit-touch.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-touch.json)、[audit-responsive2.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-responsive2.json)、[audit-slow.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-slow.json)、[audit-failure.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-failure.json)、[audit-links.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/reverify/audit-links.json)

---

## 7. 结论与放行建议

- **P0 清零**：注销删除范围、晨报空态、重启不补种子均已实测通过。
- **P1 仍有 2 个**：`/capabilities` 320+1.5 横向溢出；44pt 触控区（尤其复诊材料 42 个 16×16 复选框）仍未达标。按上一轮同一验收口径，**不建议直接判交互验收通过**。
- P2 中 handoff/visit-pack 慢网无超时、visit-pack POST 5xx、打印页脚、浮层焦点、capabilities 文案-跳转不一致仍应排期；P3「回首页」误打印可随手修。
