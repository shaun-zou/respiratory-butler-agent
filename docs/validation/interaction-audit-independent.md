# M1 聚焦复验报告（ef0a282）

- 复核对象：`feat/m1-pb3`，提交 `ef0a282`
- 复核范围：仅本轮指定的 4 项
- 方式：真实 `next start` + 系统 Chrome 157 + Playwright/CDP 真实点击与网络计数；未修改 `src/`、`tests/`
- 结论：**4/4 PASS；无 P0、无 P1。**
- 环境：`PGLITE_DIR=./.pglite-focus`，端口 3111；handoff 服务时段另起 `TZ=Europe/London` 端口 3113

---

## 1. 逐项结果

| # | 检查项 | 结果 |
| --- | --- | --- |
| 1 | `/chat?night=1`、`/night`「夜间可以做什么」唯一入口，点一次 1 个面板，动作 1 次，0 网络 | **PASS** |
| 2 | 空态「直接说哪里不舒服」只聚焦+示例，不发送、不调 `/api/chat`、不开面板 | **PASS** |
| 3 | `/handoff` h1 只有「人工服务」；无第二个「转人工」标题；动作按钮仍为「确认并转人工」 | **PASS** |
| 4 | 历史卡旧轮只读/最新轮可点；夜间固定出口「重新描述/转人工」未变 | **PASS** |

---

## 2. 实测明细

### 2.1 夜间入口唯一、单次触发、0 网络

`/chat?night=1`：

```text
触发按钮「夜间可以做什么」：1 个
点击前已打开面板：0
点击 1 次后面板：1 个
点击后面板内 trigger：1 个
点击打开产生 /api 请求：0
再点 1 次后面板：0（正常收起）
点「开始说」1 次：面板 0、API 请求 0、焦点落到「继续问…」
```

`/night`：

```text
触发按钮：1 个
点击 1 次后面板：1 个
点击打开产生 /api 请求：0
点「开始说」1 次：面板 0、API 请求 0、焦点落到「说一句就好…」
```

「转人工」动作只触发一次：

- `/chat?night=1`：1 个 `POST /api/handoff` + 1 个 `GET /api/handoff?...`，随后一次跳转 `/handoff?sessionId=...&ticket=...`；没有重复 POST。
- `/night`：1 个 `GET /api/handoff?sessionId=...&topic=night`，一次跳转 `/handoff?...&topic=night`；夜间该出口本来就是导航式，不发 POST。

证据：[chat-night-panel.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/chat-night-panel.png)、[night-panel.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/night-panel.png)、[audit-focus.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/audit-focus.json)。

### 2.2 空态蓝色卡片「直接说哪里不舒服」

`/chat?night=1` 空态：

```text
卡片按钮数量：1
点击后焦点：INPUT placeholder="继续问…"
输入框值：空
示例文案出现：true（"可以这样说：昨晚面罩一直漏气，醒来嗓子干。"）
用户气泡：0
夜间面板：0
/api/chat POST：0
全部 /api 请求：0
```

没有发送消息，没有调用 `/api/chat`，没有打开「夜间可以做什么」面板。

证据：[chat-empty-card.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/chat-empty-card.png)。

### 2.3 `/handoff` 标题与动作

服务时段（用 `TZ=Europe/London` 启动 3113，当前 15:xx 属 9:00–21:00）：

```text
h1 可见文本：人工服务 + 示例数据，待审核
全部标题：只有 1 个 h1，未出现「转人工」标题
卡片标题：人工服务单
「确认并转人工」按钮：1 个
```

- h1 的标题主体是「人工服务」，后面的「示例数据，待审核」是既有占位符徽标。
- 正文中「人工服务单」出现 2 次：1 次卡片标题「人工服务单」，1 次说明句「人工服务单草稿已由助手填好…」；**没有第二个标题**。
- 正文中「转人工」只出现在服务单元信息「用户主动转人工」中，不是标题。
- 当前真实时间 23:xx 属非服务时段，页面按设计隐藏「确认并转人工」、只保留留言/回电；服务时段下按钮文案仍为「确认并转人工」，没有改名。

证据：[handoff-service-hours.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/handoff-service-hours.png)、[handoff-service-hours.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/handoff-service-hours.json)、[handoff-heading.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/handoff-heading.png)。

### 2.4 历史卡与夜间固定出口回归

历史卡（普通 `/chat`，两轮对话）：

```text
旧轮卡片：button=0，a=0，span「重新描述」=1
强制点击旧轮 span：POST 数 2→2（delta=0），用户气泡 2→2
最新轮卡片：button=2，a=0
点击最新轮「重新描述」：输入框回填「这周趋势怎么样」，POST delta=0，焦点回输入框
```

旧轮只读、最新轮可点均正常；最新轮点击不会重复发送。

夜间固定出口（`/night` 发送「漏气」后）：

```text
「重新描述」：1 个，点击后输入框回填「漏气」、0 个 /api/night/answer POST
固定出口「转人工」：1 个，href="/handoff?sessionId=...&topic=urgent_symptom"
```

另外 AppBar 仍有 1 个「转人工」链接，这是既有顶部动作；固定出口本身未变，仍是「重新描述/转人工」。

证据：[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/chat-history.png)、[night-exits.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/night-exits.png)、[night-exits.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/focus/night-exits.json)。

---

## 3. 构建与限制

- `npm run build --script-shell=/bin/bash`：PASS。
- 本环境真实时间处于 handoff 非服务时段；为验证「确认并转人工」按钮，另起 `TZ=Europe/London` 服务时段进程实测，未改源码。
- 本轮未重复全量门禁与上一轮 20 页/打印矩阵；只做指定 4 项。上一轮 6db2aeb 的最终矩阵仍在 `docs/validation/evidence/final/`。

## 4. 剩余 P0/P1

无。
