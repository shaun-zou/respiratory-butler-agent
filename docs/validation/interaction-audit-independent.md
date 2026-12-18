# 夜间主题独立复验报告（9342827）

- 复核对象：`feat/m1-pb3`，提交 `9342827`
- 夜间固定时间：`APP_NOW=2026-12-19T23:40:00+08:00`
- 视口：390×844；真实 Chrome 157 + Playwright/CDP；浏览器时钟同步为 23:40
- 白天回归：`APP_NOW=2026-12-19T11:00:00+08:00`
- 未修改 `src/`、`tests/`

## 结论

**夜聊、夜间 handoff、白天回归均 PASS；无 P0/P1。** 仅有 2 条边界说明（不计失败）：直接打开无 ticket 的 `/handoff` 不显示「已带信息」；白天 handoff 文末仍有既有的「非服务时段可留言」静态帮助文案。

---

## 1. 逐项 PASS/FAIL

| # | 检查项 | 结果 |
| --- | --- | --- |
| 1 | `/chat?night=1` 整页深色：顶部、气泡、回复卡、依据标签、快捷卡、底部动作区、输入框、免责声明、浮层 | **PASS** |
| 2 | `/handoff` 夜间整页深色；「非服务时段」1 次；精简版六块；确认主行动可用 | **PASS（真实会话入口）** |
| 3 | 白天 `/chat` 与 `/handoff` 未被夜间样式污染 | **PASS** |
| 4 | 工程脚本/自证 | 未采用；全部由独立浏览器实测 |

---

## 2. 夜聊 `/chat?night=1`

### 2.1 整页颜色实测

| 区域 | 背景 | 前景 | 对比度/结果 |
| --- | --- | --- | --- |
| body | `rgb(11,18,32)`，带 `night-backdrop` | — | 深色铺底 |
| 顶部 AppBar | `rgb(11,18,32)`，`border-night-line` | `rgb(230,234,242)` | 15.53:1 |
| 夜间提示条 | `rgb(11,18,32)` | `rgb(230,234,242)` | 深色 |
| 用户气泡 | `rgb(19,28,46)`，`border rgb(38,50,74)` | `rgb(255,255,255)` | 17.03:1 |
| 回复卡 | `rgb(19,28,46)`，`border rgb(38,50,74)` | `rgb(230,234,242)` | 14.12:1 |
| 依据标签（「当前没有可靠依据…」） | 回复卡 `rgb(19,28,46)` | `rgb(252,165,165)` | **8.97:1** |
| 快捷卡「漏气/憋闷/口干/面罩压迫」 | 透明底落在 `rgb(11,18,32)` 上 | `rgb(230,234,242)`，border `rgb(38,50,74)` | 深色；44px 高 |
| 底部动作「重新描述/转人工」 | 透明底落在 `rgb(11,18,32)` 上 | `rgb(230,234,242)` | 深色；44px 高 |
| 输入框 | `rgb(19,28,46)`，border `rgb(38,50,74)` | `rgb(230,234,242)` | 14.12:1 |
| 常驻免责声明 | `rgb(11,18,32)` | `rgb(163,174,194)` | 深色/可读 |
| 免责浮层卡片 | `rgb(19,28,46)` | `rgb(230,234,242)` | 14.12:1 |
| 浮层遮罩 | `bg-ink-900/50` 叠在夜间底上 | — | 深色，无白底 |

- 页面顶部时间显示 **23:40**（浏览器时钟与 APP_NOW 一致）。
- 全页文字扫描：`main` 内无 `<4.5:1` 的可见文字；`main` 内无 `rgb(255,255,255)` 白底元素。
- 依据标签用真实提示「打鼾、憋醒是不是睡眠呼吸暂停？」触发，标签文本为「当前没有可靠依据，我先说确定的部分。」，不是只靠静态代码推断。

### 2.2 入口与面板

- 「夜间可以做什么」触发按钮 **1 个**；点击 1 次面板 **1 个**；再点 1 次收起。
- 打开面板时 `/api` 请求 **0 个**；「开始说」动作 **0 个** `/api` 请求，焦点回到输入框。
- 「转人工」动作仅触发 1 次：`1 POST /api/handoff` + 1 次页面跳转。

截图：[chat-night-full.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/chat-night-full.png)、[chat-night-overlay.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/chat-night-overlay.png)、[chat-night-evidence.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/chat-night-evidence.png)

---

## 3. 夜间 `/handoff`

### 3.1 真实入口与精简版区块

真实路径：`/chat?night=1` →「夜间可以做什么」→「转人工」→ `/handoff?sessionId=...&ticket=...`。

```text
← 对话
人工服务 [示例数据，待审核]

这个问题需要人工协助。当前为非服务时段（每日 9:00–21:00）……
已带上这段对话，你不需要再讲一遍。
服务单 T-mxt9sszg-woh7 · 待你确认
[确认并转人工]
[拨打 120] [返回对话]
```

| 期望区块 | 实测 |
| --- | --- |
| 说明 | 有，且「非服务时段」正文只出现 **1 次** |
| 已带信息 | 有：「已带上这段对话，你不需要再讲一遍。」 |
| 服务单号与状态 | 有：`服务单 T-... · 待你确认` |
| 确认并转人工 | **1 个**按钮，enabled |
| 拨打 120 | **1 个**链接 `tel:120` |
| 返回对话 | **1 个**链接 `/chat?...&night=1` |

精简版不渲染日间长区块：留言记录 **0**、登记回电 **0**、刷新状态 **0**。

### 3.2 深色与确认动作

| 元素 | 颜色 |
| --- | --- |
| 整页 `main` | `rgb(11,18,32)`，`night-theme` |
| 顶部 AppBar | `rgb(19,28,46)`，文字 `rgb(230,234,242)`，14.12:1 |
| 说明文字 | 深色底上的 `text-ink-600` 被夜间 token 覆盖；文字扫描 0 个 <4.5 |
| 确认主按钮 | 背景 `rgb(11,107,119)`，白字，44px 高 |
| 拨打 120 | 红底白字，44px 高 |
| 返回对话 | 深色底、浅色文字，44px 高 |

确认动作：点击「确认并转人工」→ **1 个 PATCH `{"action":"confirm"}`**，提示「已提交，进入人工队列。」，状态变为「排队中」，确认按钮消失。主行动可用。

截图：[handoff-night-via-chat.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/handoff-night-via-chat.png)、[handoff-night-confirmed.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/handoff-night-confirmed.png)

### 3.3 边界说明（不判失败）

- 直接打开 `/handoff?sessionId=...`（不带 `ticket`、不是从对话进入）时，`fromChat=false`，因此不显示「已带信息」；这是没有对话上下文可带的正确语义。真实从聊天转人工路径有该区块。
- 白天 `/handoff` 文末仍有一句既有的静态帮助文案「非服务时段可留言或预约回电…」，即使服务时段也会出现；这不是夜间样式污染，建议后续单独修文案。

---

## 4. 白天回归

| 页面 | 结果 |
| --- | --- |
| `/chat`（APP_NOW 11:00） | 浅色：body `rgb(246,247,249)`，header `rgb(255,255,255)`；`main` 无 `night-theme`，body 无 `night-backdrop`；浮层为浅色；日间「我能做什么/会话管理」正常 |
| `/handoff`（APP_NOW 11:00） | 浅色完整版；body `rgb(246,247,249)`、header `rgb(255,255,255)`；无 `night-theme`；完整区块（新建、刷新、工单卡、留言、回电）仍在；「确认并转人工」1 个 |

截图：[day-chat.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/day-chat.png)、[day-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/day-handoff.png)

---

## 5. 证据与构建

- `npm run build --script-shell=/bin/bash`：PASS。
- 颜色/元素原始数据：[theme-colors.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/theme-colors.json)、[contrast-scan.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/contrast-scan.json)、[quick-cards.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/quick-cards.json)、[evidence-label.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/evidence-label.json)
- handoff：[handoff-via-chat.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/handoff-via-chat.json)、[handoff-confirm-proof.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/handoff-confirm-proof.json)
- 白天：[day-chat.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/day-chat.png)、[day-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/night/day-handoff.png)

## 6. 剩余 P0/P1

无。
