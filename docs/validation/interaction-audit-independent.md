# M1 交互独立复核报告（最终轮 · 6db2aeb）

- 复核对象：`shaun-zou/respiratory-butler-agent`，`feat/m1-pb3`，提交 `6db2aeb`
- 复核日期：2026-12-18
- 复核方式：`next start` 生产服务 + 系统 Chrome 157 + Playwright 真实点击/Tab/PDF/请求拦截；并用工程提供的 `scripts/audit/layout-probe.mjs` 独立跑 CDP 对照，不引用其结论
- 约束：未修改 `src/`、`tests/`；未提交、未推送
- 结论：**6 项重点全部 PASS；无 P0、无 P1**。基线 6 条命令全绿。仅保留 1 条 P3 建议和若干 BLOCKED 项。

---

## 1. 基线门禁

`.npmrc` 固定 Windows `cmd.exe`，Linux 下统一加 `--script-shell=/bin/bash`。

| 命令 | 结果 | 证据 |
| --- | --- | --- |
| `npm ci --script-shell=/bin/bash` | PASS | added 151 packages，11s |
| `npm test --script-shell=/bin/bash` | PASS | 118 个测试文件、1750 个用例全部通过，42.79s |
| `npm run typecheck --script-shell=/bin/bash` | PASS | 无类型错误 |
| `npm run acceptance --script-shell=/bin/bash` | PASS | P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| `npm run e2e --script-shell=/bin/bash` | PASS | 6/6，17.3s |
| `npm run build --script-shell=/bin/bash` | PASS | 生产构建成功 |

> `e2e` 内部启动 `next dev` 会覆盖 `.next`，本次仍在 e2e 后重新 build；不是代码问题。

---

## 2. 六项重点回勾

| # | 回勾项 | 结论 |
| --- | --- | --- |
| 1 | `/capabilities` 320px+1.5x `scrollWidth<=320`，徽标不溢出 | **PASS** |
| 2 | 20 页 320px 逐元素 44×44，含复诊 42 字段、profile 修改/回滚、handoff 回电输入/下拉 | **PASS** |
| 3 | 打印未勾选字段不出现、A4 1–2 页、页脚含样本/最近上报/规则版本、无「回首页」 | **PASS** |
| 4 | handoff/visit-pack 12s 超时与退出；visit-pack POST 5xx 可读；4 页 5xx 重试 | **PASS** |
| 5 | 免责浮层 Tab/Shift+Tab 焦点陷阱；慢病管理标签与落点一致 | **PASS** |
| 6 | 注销后晨报空、重启不补种子；历史卡只读/最新可点；readiness 白天无夜间入口；夜间 120 提示去重 | **PASS** |

---

## 3. 逐项实测

### 3.1 `/capabilities` 320px + 1.5 倍字号

**PASS。** 非移动 320px 视口，DOMContentLoaded 前注入 `html { font-size: 150% }`，实测：

```text
/capabilities  vw=320  docSW=320  overflow=false
状态徽标: x=43, right=277, width=234, height=66
```

- 状态徽标完整在 320 内，`right=277`，没有横向滚动。
- 20 页全部在同一方法下 `docSW=320`；`/chat`、`/night` 也均为 320。
- 发送按钮在 1.5x 下：`x=206, right=296, width=90, height=66`，可见且可点。
- 工程脚本 `scripts/audit/layout-probe.mjs` 独立运行 `--width 320 --scale 1.5 --paths /capabilities,/chat,/night` 也输出三页 `scrollWidth=320 OK`；本报告结论以独立 Playwright 量测为准。

证据：[capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/capabilities-320-font150.png)、[chat-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/chat-320-font150.png)、[night-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/night-320-font150.png)、[audit-layout.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-layout.json)。

### 3.2 20 页 320px 逐元素 44×44

**PASS。** 在 320×800、`isMobile+hasTouch` 下逐页扫描 `a/button/input/select/textarea/summary/[role=button]`，复选框按实际 `label` 命中区计算。20 页合计 **0 个**小于 44×44 的目标。

指定元素实测：

| 元素 | 实测 |
| --- | --- |
| 复诊材料字段 | 42 个，全部有 label 命中区；最小 **254×44**，小于 44 的 0 个 |
| profile「修改」 | 4 个，均 **44×44** |
| profile「回滚」 | 4 个，均 **44×44** |
| handoff 回电手机号 | **160×44** |
| handoff 回电时段 select | **94×44** |

工程 `layout-probe.mjs --touch` 独立运行也显示 20 页 `小目标=0`，与本次结果一致。

证据：[audit-touch.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-touch.json)。

### 3.3 打印

**PASS（原生打印对话框 BLOCKED）。**

| 场景 | 页数 | 未勾选字段 | 页脚 | 回首页 |
| --- | --- | --- | --- | --- |
| 默认 38/42 | 2 页 | 身份/体重/饮酒/情绪均不出现 | 有样本数/最近上报/规则版本 | 不出现 |
| 全选 42/42 | 2 页 | 身份、体重、饮酒、情绪出现；身份为 `u-***al` | 有 | 不出现 |
| 只勾「统计区间」 | 1 页 | 身份/体重/饮酒/情绪均不出现 | 有样本数/最近上报/规则版本 | 不出现 |
| 打印版 HTML（只勾 1 项） | 1 页 | 均不出现 | 有 | 不出现 |

- 所有 PDF 均为 A4：`595.92 x 842.88 pts`。
- `window.print()` 调用 1 次；原生系统打印对话框在 headless 中无法观察，**BLOCKED**。
- 默认 2 页 PDF 的页脚位于第 2 页文末；打印版 HTML 的页脚使用 `position: fixed`。两种输出的文本均包含样本数、最近上报、计算方式版本。
- 未勾选字段由 `selected` 过滤；打印版 HTML 只遍历选中行；页面打印的「回首页」已加 `no-print`。

证据：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-default.pdf)、[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-one.pdf)、[visit-pack-all.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-all.pdf)、[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-print-html.pdf)、[audit-print.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-print.json)。

### 3.4 慢网 12s、visit-pack POST 5xx、4 页 5xx 重试

**PASS。**

慢网 15s 延迟，13s 时：

```text
/handoff:
网络有点慢，已停止等待。可以重试，或直接转人工。
按钮：重试
链接：回到对话 / 返回首页

/reports/visit-pack:
材料没加载出来
网络有点慢，已停止等待。可以重试，或直接转人工。
按钮：重试
链接：返回首页 / 转人工服务
```

- 两页都不再停在「加载中…」/骨架，`aria-busy=0`，有重试和出口。
- visit-pack POST 500：显示「导出没成功，可以重试；也可以去人工服务单，我们帮你整理。」，不再出现 `boom`，页面不崩溃。
- 5xx 重试：

| 页面 | 错误文案 | 重试 | 重试后 |
| --- | --- | --- | --- |
| `/sessions` | 「这次没加载出来，可以稍后再试」 | 有 | 恢复空态 |
| `/messages` | 可读错误 | 有 | 恢复提醒内容 |
| `/reports/morning` | 可读错误 | 有 | 恢复晨报 |
| `/handoff` | 「这次没加载出来，可以重试，或先在对话里继续」 | 有 + 回到对话/返回首页 | 恢复工单列表 |
| `/reports/visit-pack` GET 5xx | 「材料这次没加载出来…」 | 有 + 返回首页/转人工 | 恢复材料 |

证据：[slow-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/slow-handoff.png)、[slow-visitpack.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/slow-visitpack.png)、[failure-visitpack-post.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/failure-visitpack-post.png)、[audit-failure.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-failure.json)、[slow-output.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/slow-output.json)。

### 3.5 免责浮层焦点陷阱、慢病管理标签/落点

**PASS。**

- 浮层初始焦点「我知道了」；Tab 顺序：`我知道了 → 完整说明 → 我知道了 …`，全部 `inside=true`，无背景逃逸。
- Shift+Tab 反向：`完整说明 → 我知道了 …`，全部在浮层内。
- Esc 可关闭，关闭后浮层不可见。
- `/capabilities` 慢病管理按钮文案已改为「去准备就诊材料」，真实点击落点 `/reports/visit-pack?cohort=PB-2`，标签与落点一致。

证据：[chat-overlay.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/chat-overlay.png)、[overlay-output.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/overlay-output.json)。

### 3.6 注销、历史卡、readiness、夜间 120

**PASS。**

**注销**
- 未勾选确认框：按钮 disabled；勾选后 enabled。
- 点击后提示「健康数据已全部删除，仅保留一条不含健康数据的注销留痕，用于阻止空库自动补种子。」
- 删除后：`messages=0 / handoffs=0 / segments=0`；`/api/reports/morning` 返回 `empty=true`；sessions=0；handoff=0。
- 重启同一个 PGlite 目录后连续请求晨报，仍为 `empty=true`、`segments=0`，没有补种子。

**历史卡**
- 第一轮出口为 `<span>`：0 个 button、0 个 a；强制点击后 POST 数 `2→2`，用户气泡 `2→2`。
- 最新轮：1 个 button + 1 个 a；点击「生成复诊材料」真实跳转 `/reports/visit-pack?cohort=PB-2`。

**readiness**
- 白天（16:40）：夜间通道链接 **0**。
- 23:40：夜间通道链接 **1**，可进入 `/night`。

**夜间高危 120**
- 提示句「请立即联系 120 或就近急诊，不要等待。」正文出现 **1 次**。
- 字面 `120` 共 2 处：1 次提示 + 必要 CTA「拨打 120」；重复提示已去除。

证据：[privacy-deleted.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/privacy-deleted.png)、[audit-delete.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-delete.json)、[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/chat-history.png)、[history-output.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/history-output.json)、[readiness-day.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/readiness-day.png)、[readiness-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/readiness-night.png)、[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/night-highrisk.png)、[readiness-night-output.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/readiness-night-output.json)。

---

## 4. 剩余缺陷

### P0

无。

### P1

无。

### P2

无。

### P3

| ID | 问题 | 说明 |
| --- | --- | --- |
| P3-1 | visit-pack POST 5xx 的文案提到「也可以去人工服务单」，但该提示文字本身没有可点链接 | 错误可读、页面不崩溃，满足本轮「可读错误」；建议把「人工服务单」做成链接，减少用户寻找出口的成本 |

---

## 5. BLOCKED / 未验证

| 项 | 状态 | 原因 |
| --- | --- | --- |
| 原生系统打印对话框（打印机、页边距） | BLOCKED | headless Chrome 不弹系统对话框；已验证 `window.print()` 与打印媒体 PDF |
| 读屏软件（VoiceOver/NVDA） | BLOCKED | 当前环境无读屏；仅验证 DOM/焦点顺序 |
| iOS/Android 真实系统字体放大与触屏 | BLOCKED | 使用 Chrome 320px + 根字号 150% 模拟，非真机 |
| Safari / Firefox | BLOCKED | 仅 Chrome 157 |

---

## 6. 证据索引

最终轮证据目录：`docs/validation/evidence/final/`

- 布局：[audit-layout.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-layout.json)、[capabilities-320-font150.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/capabilities-320-font150.png)
- 触控：[audit-touch.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-touch.json)
- 打印：[visit-pack-default.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-default.pdf)、[visit-pack-one.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-one.pdf)、[visit-pack-all.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-all.pdf)、[visit-pack-print-html.pdf](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/visit-pack-print-html.pdf)、[audit-print.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-print.json)
- 慢网/5xx：[slow-handoff.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/slow-handoff.png)、[slow-visitpack.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/slow-visitpack.png)、[failure-visitpack-post.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/failure-visitpack-post.png)、[audit-failure.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-failure.json)
- 浮层/文案：[chat-overlay.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/chat-overlay.png)、[overlay-output.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/overlay-output.json)
- 注销/历史/门控：[privacy-deleted.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/privacy-deleted.png)、[audit-delete.json](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/audit-delete.json)、[chat-history.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/chat-history.png)、[readiness-day.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/readiness-day.png)、[readiness-night.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/readiness-night.png)、[night-highrisk.png](computer:///workspace/respiratory-butler-agent-zvyemmq3/docs/validation/evidence/final/night-highrisk.png)

---

## 7. 放行建议

- 按上一轮同一份清单，本轮 **6/6 重点 PASS**，P0/P1/P2 均为 0。
- 可以进入下一阶段；仅建议顺手把 visit-pack POST 5xx 的「人工服务单」文案做成链接（P3）。
- 原生打印对话框、读屏、真机字体放大/Safari/Firefox 保持 BLOCKED，未计入通过。
