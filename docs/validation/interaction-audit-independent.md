# M1 交互独立复核报告（feat/m1-pb3 @ 326e0f5）

- 复核对象：`shaun-zou/respiratory-butler-agent`，`feat/m1-pb3`，基线提交 `326e0f5`
- 复核日期：2026-12-18
- 复核范围：M1 全部 20 个页面路由；开发自审明确未覆盖的 7 项
- 复核方式：真实 `next start` 生产服务 + 系统 Chrome + Playwright 真实点击/Tab/打印媒体/请求拦截；未修改 `src/`、`tests/` 业务代码
- 结论：**基线门禁全绿，但 7 项中有 6 项未通过、1 项通过**。新发现 1 个 P0（注销删除范围与 DP-03 不一致，已知待拍板）、6 个 P1、7 个 P2、5 个 P3。**不建议把本次交互验收直接判为通过**，应先处理 P1 或书面豁免。

---

## 1. 环境与方法

| 项目 | 值 |
| --- | --- |
| Node / npm | Node 22.23.4 / npm 10.9.9 |
| 浏览器 | Google Chrome 157.0.8103.38（headless，系统可执行文件 `/opt/google/chrome/chrome`） |
| 自动化 | `playwright-core` 1.66.1，真实 Chromium CDP，非 JSDOM |
| 数据库 | `PGLITE_DIR=./.pglite-audit` 隔离库；首访自动种子 30 夜 |
| 服务 | `npm run start -- -p 3111`；首次引导另起 `-p 3112` + `DEMO_FIRST_RUN=1` |
| 视口 | 1280×900（桌面）、390×844（移动）、320×800（窄屏）；1.5 倍字号用 `html { font-size: 150% }` 在 DOMContentLoaded 前注入 |
| 打印 | `page.emulateMedia({ media: 'print' })` + `page.pdf({ format: 'A4' })` + `pdfinfo`/`pdftotext`；原生打印对话框无法在 headless 中观察 |

### 1.1 明确边界

- **原生打印对话框**：`window.print()` 已确认被调用 1 次，但 Chrome headless 不弹出系统对话框，**该项标记 BLOCKED，不写成通过**。
- **真实手机/系统级字体缩放**：用 Chrome 320px 视口 + 根字号 150% 模拟，不等同于 iOS/Android 系统字体放大；Safari/Firefox 未测。
- **夜间页服务端时段**：夜间页的简短模式由服务端时间决定。用 Playwright 客户端时钟可验证首页/使用页夜间入口，但不能改变服务端时间；夜间页本身按当前服务端时间（白天）验证，面板/对比度/按钮均实测。
- **原生文件保存对话框**：未测；导出 JSON 的下载内容已落盘校验。

---

## 2. 基线门禁

`.npmrc` 把 script-shell 固定为 Windows `cmd.exe`，Linux 下统一加 `--script-shell=/bin/bash`。

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `npm ci --script-shell=/bin/bash` | **PASS** | added 151 packages |
| `npm test --script-shell=/bin/bash` | **PASS** | 112 个测试文件、1697 个用例全部通过，36.24s |
| `npm run typecheck --script-shell=/bin/bash` | **PASS** | 无类型错误 |
| `npm run acceptance --script-shell=/bin/bash` | **PASS** | E1 200/200、E2 240/240、E3 20/20、对抗 60/60；P0 全绿；AC-13/20b/22/24/25 为不适用的 `—` |
| `npm run e2e --script-shell=/bin/bash` | **PASS** | HTTP e2e 6/6，17.3s |
| `npm run build --script-shell=/bin/bash` | **PASS** | 生产构建成功，生成 `.next/BUILD_ID` |

> 注意：`npm run e2e` 内部会启动 `next dev`，会覆盖 `.next` 生产产物；本次在 e2e 之后重新执行了 `build`，最终构建为 PASS。这是运行顺序问题，不是代码缺陷。

---

## 3. 20 个页面逐页清单

判定说明：`PASS` 表示该维度真实操作通过；`FAIL` 表示有可复现缺陷；`N/A` 表示该页无此交互。

| # | 路由 | 加载 | 真实点击覆盖 | Tab/焦点环 | 320px | 320px+1.5x | 结论 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `/` | 200 | 看详情、依据、发送、快捷问、首次引导两分支 | PASS | PASS | PASS | PASS |
| 2 | `/chat` | 200 | 浮层、发送、快捷问、历史卡、重描述、照这个做、转人工、生成材料、更多（当前数据不出现） | FAIL（浮层焦点逃逸） | PASS | **FAIL（414px 溢出）** | FAIL |
| 3 | `/night` | 200 | 面板、开始说、4 chips、发送、重描述、预览、高危、转人工 | PASS | PASS（面板按钮均 44pt） | **FAIL（414px 溢出）** | FAIL |
| 4 | `/handoff` | 200 | 新建、留言、回电、详情展开/收起、确认、取消、坐席接起、已解决、刷新 | PASS | PASS | PASS | PASS（触控区见 P2） |
| 5 | `/setup` | 200 | 开始配对、三步完成、自检、没成功×3、卡住了、离线引导 | PASS | PASS | PASS | PASS |
| 6 | `/readiness` | 200 | 3 项复选框、完成态、夜间通道 | PASS | PASS | PASS | FAIL（白天暴露夜间入口，P2） |
| 7 | `/prewear` | 200 | 4 个主题、照这个做、再问问、找人工 | PASS | PASS | PASS | PASS |
| 8 | `/using` | 200 | 事件切换、已解决、还没解决、夜间入口门控 | PASS | PASS | PASS | PASS |
| 9 | `/capabilities` | 200 | 全量链接；慢病管理「去对话」 | PASS | **FAIL（331px 溢出）** | **FAIL（496px 溢出）** | FAIL |
| 10 | `/sessions` | 200 | 删除取消/确认、清空全部取消/确认、继续对话 | PASS | PASS | PASS | PASS（5xx 无重试，P3） |
| 11 | `/messages` | 200 | 只读提醒历史；无删除控件 | PASS | PASS | PASS | PASS（5xx 无重试，P3） |
| 12 | `/settings/profile` | 200 | 修改、取消、保存、回滚 | PASS | PASS | PASS | PASS（触控区 42px，P2） |
| 13 | `/settings/privacy` | 200 | 授权撤回/恢复、核心禁改、导出、注销勾选门禁 | PASS | PASS | PASS | FAIL（注销后遥测仍在，P0） |
| 14 | `/reports` | 200 | 依据、回首页 | PASS | PASS | PASS | PASS |
| 15 | `/reports/morning` | 200 | 返回、完整报告、指标入口 | PASS | PASS | PASS | PASS（5xx 无重试，P3） |
| 16 | `/reports/metric` | 200 | AHI/使用时长/漏气 tabs、依据、重试 | PASS | PASS | PASS | PASS |
| 17 | `/reports/trace` | 200 | 返回、首页 | PASS | PASS | PASS | PASS |
| 18 | `/reports/visit-pack` | 200 | 42 个字段、确认复诊日、JSON 导出、打印、打印版、演示失败 | PASS | PASS | PASS | FAIL（打印，P1） |
| 19 | `/disclaimer` | 200 | 返回对话、功能说明 | PASS | PASS | PASS | PASS |
| 20 | `/disconnect` | 200 | 7 个日期、转人工、返回 | PASS | PASS | PASS | PASS（日期按钮 28px，P2） |

补充：
- 20 页全部返回 200；**92 次内部链接真实点击、44 个唯一目标、0 个 404/5xx 死链**。
- 首次引导：`/?firstRun=1` 两分支均真实点击通过；「有，去配对」写 `rb_cohort=has` 并进 `/setup`；「没有，先了解」进 PB-3 首页且不写 cohort。
- 夜间入口门控：`/` 与 `/using` 在 23:40 出现「夜间不舒服」，白天隐藏；**`/readiness` 白天仍固定渲染「夜间通道」**（[readiness/page.tsx#L152](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/readiness/page.tsx#L152)），与另外两页的门控不一致。

---

## 4. 七项逐项结论

### 4.1 第 1 项：真实点击 / Tab 顺序 / 焦点环 / 死链 / 历史卡 / 最新轮

**结论：FAIL**（大部分通过；浮层焦点陷阱与一个文案-跳转不一致不通过）

| 子项 | 结果 | 证据 |
| --- | --- | --- |
| 20 页加载 | PASS | 全部 HTTP 200，无页面级异常（除注入 5xx 的场景） |
| 内部链接 | PASS | 92 次点击、44 个唯一目标，0 个 404/5xx；`tel:` 未出现 |
| 按钮/卡片/chip/toggle/checkbox/switch/details/AppBar | PASS | 逐页真实点击，结果与预期一致 |
| 更多菜单 | N/A | 当前真实数据最多 2 个出口，未出现「更多」；未构造 >2 出口，展开行为未验证 |
| Tab 顺序 | PASS | 每页 3–50 个焦点停靠，覆盖主要可见控件；未发现键盘陷阱（浮层除外） |
| 焦点环 | PASS | 所有键盘 Tab 焦点均为品牌色 2px outline；日期输入聚焦也可见 |
| 历史快捷卡只读 | PASS | 旧轮次为 `<span>`，无 `button/a/onClick/href`；点击后 POST 数不变、消息数不变 |
| 最新轮可点 | PASS | 最新轮有 `button/a`；`生成复诊材料` 真实跳转 `/reports/visit-pack` |
| 重复发送 | PASS | 发送按钮双击仅 1 次 POST；出口按钮双击也仅 1 次应用请求（按钮在首次点击后卸载/变更） |
| 无反应/错误跳转 | FAIL | `/capabilities` 慢病管理按钮文案「去对话」，实际直达 `/reports/visit-pack?cohort=PB-2`，不经过对话（见 P2-6） |
| 浮层焦点 | FAIL | `role="dialog" aria-modal="true"` 但未做焦点陷阱：初始焦点在「我知道了」，Tab 两次后焦点逃到背景「我能做什么」，背景未 inert（见 P2-1） |

历史卡 DOM 证据（第二轮回看第一轮）：

```html
<span class="...">照这个做</span>
<span class="...">重新描述</span>
```

点击该 span 后：`POST /api/chat` 数量 `0 → 0`，用户气泡 `1 → 1`。

### 4.2 第 2 项：夜间页 / 夜间面板真实视觉、对比度、44pt

**结论：FAIL**（面板与按钮通过；页面底部 SA-1 声明对比度不通过）

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 白底白字 | PASS | 未发现白底白字；面板文字最低对比度 4.84:1（「示例数据，待审核」），按钮最低 6.21:1（「发送」） |
| 夜间面板对比度 | PASS | 面板深色底 `#0b1220` 上正文 `#e6edf7`，对比度约 15.5:1 |
| 44pt 触控区 | PASS | 面板按钮最小 68×44，「开始说」；chips 均 ≥44 高；页面按钮均 ≥44 |
| 面板内容 | PASS | 3 项说明；「明早看报告」是纯文本行，无 button/a |
| 开始说 | PASS | 关闭面板并把焦点移到输入框 |
| 高危 SA-6 | PASS（有重复句，P3-5） | `胸痛` 显示「请立即联系 120」+「立即转人工」+「拨打 120」；同一句 120 提示在正文中重复 2–3 次 |
| **页面底部声明** | **FAIL** | 夜间页复用 `Disclaimer` 的 `text-ink-600`（深灰），落在 `#0b1220` 深色底上，实测 **2.44:1**，低于 4.5:1；SA-1 医疗声明在夜间几乎不可读 |

对比度证据（Chrome 计算值）：

```text
element: main 内 SA-1 声明 span
color: rgb(71, 84, 103)   /* #475467 */
background: rgb(11, 18, 32) /* #0b1220 */
contrast: 2.44
```

源码：[night/page.tsx#L320](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/night/page.tsx#L320) + [Disclaimer.tsx#L11](file:///workspace/respiratory-butler-agent-zvyemmq3/src/components/Disclaimer.tsx#L11)。

> 影响：夜间场景下最需要被看见的「不做诊断、不调参数、出现不适应就医」声明反而最难读。既有 `tests/ui/night-contrast.test.ts` 只锁 token 色对，没有覆盖这个实际组件组合。

### 4.3 第 3 项：历史快捷卡灰化只读

**结论：PASS**

- 旧轮次出口渲染为 `<span>`，DOM 中无 `button`、`a`、`href`、`onClick`，也没有 `tabindex`，Tab 不会聚焦。
- 真实强制点击旧轮次 span：`POST /api/chat` 请求数不变，用户气泡数不变，页面无任何发送。
- 最新轮仍为 `button/a`；点击 `生成复诊材料` 真实跳转 `/reports/visit-pack`，点击 `转人工` 真实创建工单并跳转 `/handoff?...&ticket=...`。
- 灰化视觉：旧轮次使用 `text-ink-500`/`border-line`，与最新轮品牌色按钮有明显差异；截图见 [chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/chat-history.png)。

### 4.4 第 4 项：打印（A4、1–2 页、只打印已勾选、脱敏、页脚）

**结论：FAIL**（A4 与脱敏通过；页数、字段过滤、页脚不通过；原生对话框 BLOCKED）

| 子项 | 结果 | 证据 |
| --- | --- | --- |
| 打印调用 | PASS | 点击「打印复诊材料」后 `window.print()` 调用 1 次；打印媒体下按钮/输入框全部隐藏 |
| 原生打印对话框 | **BLOCKED** | headless Chrome 不弹系统对话框，无法观察；未写成通过 |
| A4 | PASS | `pdfinfo`：`595.92 x 842.88 pts (A4)` |
| 1–2 页 | **FAIL** | 默认勾选 38/42 项，`page.pdf` 为 **3 页**；只勾 1 项才 1 页 |
| 只打印已勾选 | **FAIL（页面打印）** | 页面打印本身会隐藏未勾选行：打印媒体下显示 38 行、隐藏 4 行；但页头「身份信息（已脱敏）｜当前值 u-***al」不在 `print-hide` 内，取消勾选仍会打印 |
| 只打印已勾选 | **FAIL（打印版 HTML）** | 「打印版（PDF）」生成的 HTML **无条件渲染全部 42 行**，即使只勾 1 项，PDF 仍包含「身份信息、体重、饮酒、情绪」等未勾选字段 |
| 身份脱敏 | PASS | 全程只出现 `u-***al`，未出现 `u-local` 全量标识；手机号回电显示 `138****8000` |
| 页脚统计 | **FAIL** | 页面无独立 `<footer>`；统计区间/样本/最近上报/规则版本只是可勾选的「使用概况」行。只勾「统计区间」时，样本数、最近上报从打印输出消失；打印版 HTML 虽包含统计，但同样不是固定页脚 |
| 打印版页数 | PASS | 打印版 HTML 为 2 页 A4（但它包含全部未勾选字段） |

关键证据：
- 默认 PDF：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-default.pdf)（3 页）
- 只勾 1 项 PDF：[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-one.pdf)（1 页，页头仍含脱敏身份）
- 打印版 HTML PDF：[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-print-html.pdf)（2 页，含全部未勾选字段）
- 打印版 HTML 截图：[visit-pack-print-html.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-print-html.png)

源码：
- 页面打印字段过滤：[visit-pack/page.tsx#L205-L219](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L205-L219)
- 打印版 HTML 无条件遍历全部 rows：[visit-pack.ts#L312-L324](file:///workspace/respiratory-butler-agent-zvyemmq3/src/lib/scenarios/visit-pack.ts#L312-L324)
- 身份页头不在 `print-hide`：[visit-pack/page.tsx#L167-L176](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L167-L176)

### 4.5 第 5 项：删除类写操作

**结论：FAIL**（会话/资料/授权/注销路径均可操作；但注销删除范围与 DP-03 不一致）

| 操作 | 取消路径 | 确认路径 | 数据是否真实删除 | 结论 |
| --- | --- | --- | --- | --- |
| 单条会话删除 | 原生 confirm 取消：**0 个 DELETE**，2 行不变 | 确认：**1 个 DELETE**，2 行→1 行，提示「已删除，上下文下一轮立即剔除」 | `/api/sessions` 不再返回该会话 | PASS |
| 清空全部会话 | 取消：行数不变，0 个 DELETE | 确认：行数→0，显示「还没有历史会话」 | 会话列表为空 | PASS |
| 转人工工单（会话删除后） | — | — | **保留**：`/api/handoff?sessionId=s-audit-del1` 仍返回 1 张工单 `T-mxso0l79-qotn` | PASS（符合页面声明「人工服务单不会随会话删除」） |
| 资料修改 | 取消：0 个 POST，退出编辑 | 保存：1 个 POST `{action:update,block:goal,patch:{type:steady},reason:...}` | 目标变更；回滚可用，回滚后恢复上一版 | PASS |
| 授权撤回 | — | 1 个 PATCH `{key:"reminder_push",granted:false}` | UI「已授权」→「已撤回」；恢复后重新授权；核心项「必需，不可关」禁用 | PASS |
| 注销并删除 | 未勾选：按钮禁用；勾选后再取消勾选：重新禁用 | 1 个注销请求；提示「已删除本机数据…」 | 会话 0、消息 0、工单 0、画像/授权重置；**但 87 段设备记录仍在，晨间报告仍返回 7 小时 28 分** | **FAIL（P0-1）** |
| 消息删除 | — | — | 消息中心无删除控件；页面明确「提醒历史只读」，API 只有 GET | N/A（按设计只读） |

注销后实测：

```json
{
  "counts": { "messages": 0, "handoffs": 0, "segments": 87 },
  "sessionsCount": 0,
  "morningUsage": "7 小时 28 分",
  "handoffTickets": 0
}
```

这与隐私页自己写的删除范围「遥测原始段…删除后业务侧不可恢复」以及 PRD DP-03 不一致；页面同时显示「设备原始分段与设备绑定需服务侧同步注销，本机 MVP 暂留，已登记待拍板」，说明是**已知待决策项**，但验收必须明确豁免或补齐，不能按已删除验收。

### 4.6 第 6 项：320px 宽 + 1.5 倍字号

**结论：FAIL**（17 页通过，3 页横向溢出）

| 页面 | 320px 正常 | 320px + 1.5x | 证据 |
| --- | --- | --- | --- |
| `/capabilities` | **FAIL：331px** | **FAIL：496px** | 右上状态徽标 `shrink-0` 宽 269.8px（1.5x 时 404.8px），把标题挤到每行 1 字；页面横向滚动 |
| `/chat` | PASS | **FAIL：414px** | 输入框 `flex-1` 宽 309px，发送按钮 x=345、right=414，完全在 320 视口外 |
| `/night` | PASS | **FAIL：414px** | 与 chat 同一输入行；发送按钮 x=345、right=414 |
| 其余 17 页 | PASS | PASS | `scrollWidth == 320`，无横向滚动、无按钮不可见 |

关键 DOM 片段：

```html
<!-- capabilities：状态徽标不换行，撑破 320 -->
<span class="shrink-0 rounded px-2 py-1 text-meta bg-good-50 text-good-700">
  昨夜 2026-12-17 摘要已生成 · 有 11 个夜晚可用
</span>

<!-- chat / night：输入框没有 min-w-0，按钮被推出视口 -->
<input class="min-h-touch flex-1 rounded-lg border ..." />
<button class="min-h-touch rounded-lg bg-brand-700 px-4 ...">发送</button>
```

源码：
- [capabilities/page.tsx#L71-L77](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/capabilities/page.tsx#L71-L77)
- [chat/page.tsx#L649-L658](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/chat/page.tsx#L649-L658)
- [night/page.tsx#L303-L312](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/night/page.tsx#L303-L312)

截图：
- [capabilities-320.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/capabilities-320.png)
- [capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/capabilities-320-font150.png)
- [chat-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/chat-320-font150.png)
- [night-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night-320-font150.png)

> 方法说明：若在移动仿真 context 中页面加载后再改根字号，Chrome 的移动布局视口会被重算为 414，得到假阴性；本次改为**非移动 320px 视口 + 预加载注入 150%**，才复现真实 `scrollWidth=414`。报告的 FAIL 以该方法为准。

### 4.7 第 7 项：慢网 / 5xx 的重试、转人工出口、骨架/空态

**结论：FAIL**（部分页面可恢复；存在崩溃与无限等待）

| 场景 | 结果 | 实测 |
| --- | --- | --- |
| `/` 5xx | PASS | 「这次没生成好，请重新描述」+「重试」+「问问助手」；点重试后第 2 次请求成功，摘要出现 |
| `/` 15s 慢响应 | PASS | 12s 超时后进入弱网提示 + 重试 |
| `/chat` 5xx | PASS | 降级气泡「这次没生成好，请重新描述」+「重新描述」+「转人工」；重描述只回填输入框，不重复 POST |
| `/chat` 15s 慢响应 | **FAIL** | 13.5s 后仍显示「已收到 · 正在查你的数据」，无超时、无重试、无降级；输入框仍可用，转人工仍在头部 |
| `/night` 5xx | PASS | 「这次没生成好…」+「重新描述」+「转人工」 |
| `/night` 15s 慢响应 | **FAIL** | 13.5s 后仍为「…」，4 个 chip 全部 disabled，发送按钮文案「…」，无超时；仅头部转人工可用 |
| `/handoff` 5xx | PASS（有瑕疵） | 页面显示原始 `boom`，但仍有「刷新状态」「新建设备问题服务单」「去对话说转人工」出口；属 P3 文案问题 |
| `/sessions` 5xx | **FAIL** | 只有「这次没加载出来，可以稍后再试」，**无重试按钮**；仅「继续对话/首页」 |
| `/messages` 5xx | **FAIL** | 只有错误文案，**无重试**；仅「首页/设置」 |
| `/reports/morning` 5xx | **FAIL** | 只有错误文案，**无重试**；仅「首页/完整报告」 |
| `/reports/metric` 5xx | PASS | 「重试」按钮真实重发请求并恢复内容 |
| `/reports/visit-pack` GET 5xx | **FAIL（P1）** | 页面直接崩溃：`Application error: a client-side exception has occurred`；控制台 `TypeError: Cannot read properties of undefined (reading 'sections')`，无重试、无转人工、无返回 |
| `/reports/visit-pack` POST 5xx | **FAIL** | 只显示原始 `boom`，无重试、无降级工单；与「演示：导出失败」的降级路径不一致 |
| `/reports/visit-pack` 演示失败 | PASS | 自动创建工单，给「查看人工服务单」「复制留言」两条路 |

证据：
- [failure-home-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/failure-home-500.png)
- [failure-night-500.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/failure-night-500.png)
- [failure-visitpack-crash.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/failure-visitpack-crash.png)
- [slow-chat.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/slow-chat.png)
- [slow-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/slow-night.png)

`visit-pack` 崩溃源码：[visit-pack/page.tsx#L47-L58](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L47-L58)。5xx 返回 `{error:"boom"}` 时仍执行 `setState(d)`，随后 `state?.pack.sections` 读到 `undefined`，客户端异常。

---

## 5. 新发现问题与严重级别

### P0

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P0-1 | 注销删除后遥测原始段仍保留：87 段设备记录、晨间报告仍返回 7h28m；与页面删除范围文案和 PRD DP-03「删除设备原始数据」不一致 | 隐私页「当前含 0 条对话消息、0 张人工服务单、87 段设备记录」；`/api/reports/morning` 仍返回 `usage=7 小时 28 分`；[privacy/delete/route.ts#L4-L6](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/api/privacy/delete/route.ts#L4-L6) 与 [#L62-L70](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/api/privacy/delete/route.ts#L62-L70) 明确写「暂留、待拍板」 | 这是医学/合规待拍板项，不能由测试擅改；需负责人书面豁免或补齐删除链路后再验收 |

### P1

| ID | 问题 | 位置/证据 | 建议 |
| --- | --- | --- | --- |
| P1-1 | `/capabilities` 在 320px 横向溢出 331px，1.5x 溢出 496px；标题被挤成每行 1 字 | 状态徽标 `shrink-0`；截图 [capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/capabilities-320-font150.png) | 徽标允许换行/限宽，或把标题与徽标改为上下布局 |
| P1-2 | `/chat`、`/night` 在 320px+1.5x 输入行溢出到 414px，发送按钮完全在屏幕外 | input 无 `min-w-0`；发送 x=345/right=414 | 给 input 加 `min-w-0`，并允许发送按钮换行或缩窄 |
| P1-3 | 夜间页底部 SA-1 声明对比度 2.44:1，深灰字落在深蓝底 | [Disclaimer.tsx#L11](file:///workspace/respiratory-butler-agent-zvyemmq3/src/components/Disclaimer.tsx#L11) + [night/page.tsx#L320](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/night/page.tsx#L320) | 夜间页使用 `text-night-muted` 等高对比 token；补组件级对比测试，不只测 token 对 |
| P1-4 | `/reports/visit-pack` 在 GET 5xx 时整页客户端崩溃 | `TypeError: Cannot read properties of undefined (reading 'sections')`；[page.tsx#L47-L58](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/visit-pack/page.tsx#L47-L58) | 检查 `res.ok`/`d.pack`，进入可重试错误态；补 5xx 用例 |
| P1-5 | 复诊材料默认打印 3 页，超出「1–2 页」 | [visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-default.pdf) 3 页 A4 | 压缩默认字段/行距/趋势表，或默认只选核心字段 |
| P1-6 | 「打印版（PDF）」无条件打印全部 42 个字段，包含未勾选的身份、体重、饮酒、情绪 | [visit-pack.ts#L312-L324](file:///workspace/respiratory-butler-agent-zvyemmq3/src/lib/scenarios/visit-pack.ts#L312-L324)；[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-print-html.pdf) 只勾 1 项仍含全部 | 打印 HTML 按 `selectedFields` 过滤；页头身份也随勾选隐藏 |

### P2

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P2-1 | 免责声明浮层 `aria-modal=true` 但没有焦点陷阱：Tab 两次后焦点到背景，背景未 inert | 初始焦点「我知道了」；Tab1 完整说明；Tab2「我能做什么」`inside=false` | 加 focus trap/背景 inert，或降级为非 modal 的普通提示 |
| P2-2 | 44pt 触控区系统性不足：20 页中 15 页至少 68 个可见目标 <44pt（部分页统计截断） | 头部文字链接 20px 高；复诊材料复选框 16×16；断连日期按钮 28px 高；handoff 回电 select 22px；profile 修改/回滚 42px 宽 | 统一 `min-h-touch`，复选框给 label/包裹层至少 44pt |
| P2-3 | 慢网无超时：抽查 chat/night/sessions 请求可无限等待；night 还会禁用全部 chip | chat 13.5s 仍「已收到 · 正在查你的数据」；night 13.5s 仍「…」且 chips disabled；sessions 骨架一直保留 | 统一 fetch 超时（如 12s）+ 明确错误态 + 重试；保留转人工出口 |
| P2-4 | visit-pack POST 5xx 只显示原始 `boom`，不进入降级工单流程 | 5xx 后底部只有 `boom`；「演示：导出失败」才有降级 | 按 `!res.ok` 走与演示失败相同的 fallback |
| P2-5 | 打印无固定页脚，统计区间/样本/最近上报/规则版本是可取消的普通行；只勾 1 项时统计丢失 | [visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-one.pdf) | 增加固定页脚，始终打印区间/样本/最近上报/规则版本 |
| P2-6 | `/capabilities` 慢病管理按钮写「去对话」但直达 `/reports/visit-pack`，用户预期与结果不一致 | 真实点击后 URL `/reports/visit-pack?cohort=PB-2`，未到 chat | 改文案为「生成沟通材料」或改为先到对话 |
| P2-7 | 夜间入口门控不一致：`/`、`/using` 白天隐藏，`/readiness` 白天仍显示「夜间通道」 | [readiness/page.tsx#L152](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/readiness/page.tsx#L152) 固定渲染 | 统一用夜间门控组件，或确认 readiness 是例外并写清 |

### P3

| ID | 问题 | 证据 | 建议 |
| --- | --- | --- | --- |
| P3-1 | handoff 5xx 直接显示原始 `boom`，不是用户可读文案 | [handoff/page.tsx#L126](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/handoff/page.tsx#L126) / [#L149](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/handoff/page.tsx#L149) | 统一错误文案映射 |
| P3-2 | sessions / messages / morning 5xx 只有错误文案，没有重试按钮 | [sessions#L69](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/sessions/page.tsx#L69)、[messages#L39](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/messages/page.tsx#L39)、[morning#L62](file:///workspace/respiratory-butler-agent-zvyemmq3/src/app/reports/morning/page.tsx#L62) | 给 StateBlock 加 `action={重试}` |
| P3-3 | 复诊材料打印头部仍打印「回首页」链接 | 打印版 PDF 文本含「回首页」；打印媒体只隐藏 button/input，未隐藏导航链接 | 打印样式隐藏 `.print-hide` 导航 |
| P3-4 | 20 页每页控制台均有 favicon 404 | `Failed to load resource: 404`，URL `/favicon.ico` | 补 favicon 或显式忽略；不影响功能 |
| P3-5 | 夜间高危回答重复同一句「请立即联系 120 或就近急诊，不要等待」2–3 次 | [night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night-highrisk.png)；DOM 文本中该句出现 3 次 | 合并 conclusion/tail 的重复句；安全信息应强化而不是重复 |

---

## 6. 与原自审的差异

原 [interaction-audit.md](file:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/interaction-audit.md) 明确未覆盖的 7 项，本次结论如下：

| 原自审未覆盖项 | 本次结论 | 差异 |
| --- | --- | --- |
| 真实点击、Tab、焦点环 | 大部分通过；浮层焦点逃逸 | 原自审未发现 `aria-modal` 无焦点陷阱 |
| 夜间面板实际视觉 | 面板通过；底部 SA-1 2.44:1 不通过 | 原自审用 token 对单测判 pass，未覆盖 Disclaimer 组件实际背景 |
| 历史卡只读视觉/Tab | 通过 | 与自审一致 |
| 打印对话框/HTML | 对话框 BLOCKED；HTML 3 页且未按勾选过滤 | 原自审仅验证 `format=html` 返回 200，未验证打印结果；「1–2 页」实际不成立 |
| 删除类写操作 | 会话/资料/授权/注销路径可操作；遥测未删 | 原自审未发现注销后 87 段设备记录仍在 |
| 320px + 1.5x 全页视觉 | 3 页不通过 | 原自审只做组件级，未做全页 |
| 慢网/5xx | 多处不通过 | 原自审仅源码/单测；真实注入后发现崩溃与无限等待 |

另外，原自审已修的两个聊天 44pt 链接本次复测通过；但 44pt 问题在其他 15 页仍系统性存在，不能据「聊天链接已修」判定 AC-20a 全站通过。

---

## 7. 未验证 / BLOCKED 清单

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 系统原生打印对话框（选择打印机、页边距） | BLOCKED | headless Chrome 不弹系统对话框；仅验证 `window.print()` 调用与打印媒体 PDF |
| 原生「另存为」文件对话框 | BLOCKED | 下载内容已校验，但系统保存 UI 未测 |
| iOS/Android 系统字体放大、真实触屏 | BLOCKED | 当前为 Chrome 320px 视口 + CSS 150%，非真机 |
| Safari / Firefox | BLOCKED | 仅 Chrome 157 |
| 夜间页服务端 23:40 模式 | BLOCKED | 无法改服务端时钟；客户端时钟只验证了首页/使用页夜间入口 |
| 3G/弱网真实链路 | 替代验证 | 用 15s 延迟与 `timedout` abort 模拟；未用真实弱网仪 |

---

## 8. 证据索引

截图与 PDF 均在 `docs/validation/evidence/`：

- 历史卡：[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/chat-history.png)
- 夜间面板：[night-panel.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night-panel.png)
- 夜间高危：[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night-highrisk.png)
- 浮层：[chat-overlay-fresh.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/chat-overlay-fresh.png)
- 首次引导：[first-run-gate.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/first-run-gate.png)
- 打印默认 3 页：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-default.pdf)
- 只勾 1 项：[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-one.pdf)
- 打印版全字段：[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/visit-pack-print-html.pdf)
- 5xx 崩溃：[failure-visitpack-crash.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/failure-visitpack-crash.png)
- 慢网 chat：[slow-chat.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/slow-chat.png)
- 慢网 night：[slow-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/slow-night.png)
- 320px：[home-320.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/home-320.png)、[capabilities-320.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/capabilities-320.png)
- 320px+1.5x：[capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/capabilities-320-font150.png)、[chat-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/chat-320-font150.png)、[night-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night-320-font150.png)
- 注销后：[privacy-deleted.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/privacy-deleted.png)

---

## 9. 建议的下一步（不改业务代码，仅排序）

1. 先由负责人裁决 **P0-1 注销删除范围**（遥测原始段/设备绑定）：补齐删除或书面豁免，否则隐私验收不能关闭。
2. 修 6 个 P1：capabilities 320 布局、chat/night 输入行、夜间 SA-1 对比度、visit-pack 5xx 崩溃、默认 3 页、打印版按勾选过滤。
3. 补 3 类自动化：
   - 320px + 1.5x 全页 `scrollWidth` 门禁（非移动 context 预注入字号）；
   - 打印 PDF 页数与文本字段门禁（只勾 1 项断言未勾字段不出现）；
   - 5xx/慢网路由级用例（visit-pack GET 5xx、chat 超时、sessions 重试）。
4. P2 按版本排期；P3 可随手修。
