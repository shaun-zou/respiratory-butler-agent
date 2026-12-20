# feat/ui-e2 · f0bbec5 最后一轮只读定向复查

> 审查对象：`respiratory-butler-agent` / `feat/ui-e2` / `f0bbec5`
> 只读：未修改 `src/`、`tests/`、配置或既有文档；仅新增本证据目录。
> 方式：生产构建 + 真实 Chrome 157 + CDP；320×568 + html 24px（1.5×）实测。
> 结论：**三项全部 PASS。可合 main。**

---

## 0. tip 说明

- 代码 tip：`f0bbec5`（`fix(ui-e2): 320+1.5 复诊材料字段行溢出与顶栏标题被挤压`）。
- 远端 `feat/ui-e2` 当前 tip：`93890a7`；与 `f0bbec5` 的差异仅为 3 张证据 PNG，无代码差异。
- 本次严格检出并验证 `f0bbec5`；工作区无代码改动。

---

## 1. `/reports/visit-pack`：320 宽 + 1.5× —— PASS

实测：

| 项 | 实测值 | 判定 |
|---|---|---|
| `documentElement.scrollWidth` | **320** | PASS（≤320） |
| `clientWidth` | 320 | — |
| 越界元素（`rect.right > 320` 或内容超出视口） | **0** | PASS |
| 越界文本 Range（`right > 320`） | **0** | PASS |
| 字段行总数 | 42 | — |
| 42 行文本最大右边界 | **271px** | PASS（<320） |
| 被截断的值（`scrollWidth > clientWidth`） | **0** | PASS |
| 「使用达标情况」值列 | 宽 64px，文本完整，4 行 | PASS |
| 值文本最大右边界 | **242px** | PASS |

「使用达标情况 / 27/27 晚达标（100%）」实际呈现为：

```text
使用达标情况  27/27
              晚达标
              (100
              %)
```

文本完整、无裁剪、无横向滚动；`(100%)` 在 64px 值列内换行显示。属于可读但偏紧的排版，登记为 P2 优化项（不影响 PASS）。

证据：
- [复诊材料 320+1.5 视口](../screenshots/visit-pack/320-f150-viewport.png)
- [字段行特写](../screenshots/visit-pack/320-f150-row.png)
- `raw/visit-pack-rows.json`（42 行逐行宽高/行数/是否截断）

---

## 2. 15 个 AppBar 页面：320 宽 + 1.5× —— PASS 15/15

判定口径：`header ≤96px`、`h1` 唯一、可见行数 ≤2、无垂直/水平裁剪、标题全文等于预期、页面 `scrollWidth ≤320` 且无越界元素/文本。

| 页面 | h1 | h1 宽 | 行数 | header | 页面宽 | 截断 | 判定 |
|---|---|---|---|---|---|---|---|
| `/reports` | 周报 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/reports/morning` | 晨间摘要 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/reports/metric` | **指标详情** | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/reports/trace` | **依据** | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/reports/visit-pack` | 就诊材料 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/messages` | 消息中心 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/sessions` | 会话管理 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/capabilities` | 我能做什么 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/readiness` | 睡前就绪清单 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/settings/profile` | 方案与画像 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/settings/privacy` | 隐私与授权 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/prewear` | 佩戴前卡点 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/disconnect` | 昨夜摘机 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/setup` | 配对与自检 | 224 | 1 | 96 | 320/320 | 无 | PASS |
| `/disclaimer` | 免责与能力边界 | 224 | 1 | 96 | 320/320 | 无 | PASS |

- `/reports/metric` 显示完整「指标详情」，`/reports/trace` 显示完整「依据」。
- 15 页 `h1` 均为 1 行、宽 224px（标题独占整行），`scrollHeight/scrollWidth` 均未超出 `clientHeight/clientWidth`，文本 Range 无越界。
- 15 页 `header` 均为 **96px**，徽标均在 `h1` 外（新结构中位于 header 下方）。
- 15 页均无横向溢出。

关键截图：
- [指标详情 320+1.5](../screenshots/appbar/reports-metric-320-f150.png)
- [依据 320+1.5](../screenshots/appbar/reports-trace-320-f150.png)
- [复诊材料 320+1.5](../screenshots/appbar/reports-visit-pack-320-f150.png)
- 其余 12 页：`screenshots/appbar/*-320-f150.png`

---

## 3. 焦点环回归 —— PASS 4/4

真实键盘 Tab 命中；`getComputedStyle` + 截图像素扫描：

| 场景 | 模式 | outline | 环宽 | 像素色 | 内侧 | 判定 |
|---|---|---|---|---|---|---|
| 日间 `/messages`「调整提醒策略」 | 390 | 2px / offset 2px | 2px | `rgb(11,107,119)` | 无白色内环 | PASS |
| 夜间 `/night`「发送」 | 390 | 2px / offset 2px | 2px | `rgb(125,211,252)` | 无白色内环 | PASS |
| 日间 `/messages`「调整提醒策略」 | 320+1.5 | 2px / offset 2px | 2px | `rgb(11,107,119)` | 无白色内环 | PASS |
| 夜间 `/night`「发送」 | 320+1.5 | 2px / offset 2px | 2px | `rgb(125,211,252)` | 无白色内环 | PASS |

- 4 组均 `outline-style: solid`、`outline-offset: 2px`。
- `box-shadow` / `::before` / `::after` 均无 `inset`；按钮内侧 6px 全为按钮底色，无白色内环。
- 未发现 `-2px` 内环回归。

证据：
- [日间 320+1.5 焦点环](../screenshots/focus/day-messages-primary-320-f150-element.png)
- [夜间 320+1.5 焦点环](../screenshots/focus/night-send-320-f150-element.png)
- `raw/results.json`

---

## 4. 工程门禁

| 项 | 结果 |
|---|---|
| `next build` | 成功；BUILD_ID `SR-huUiEVazHbqZ1QkYgw` |
| `vitest run tests/ui tests/reports` | 36 文件 / 387 用例全部通过 |
| `tsc --noEmit` | exit 0 |
| 真实浏览器 | Chrome 157.0.8103.38（CDP 9333） |

---

## 5. 优先级

- **P0：无。**
- **P1：无。** 上一轮 320+1.5 复诊材料 5px 横向溢出已修复；上一轮 AppBar 标题挤压已修复。
- **P2（可选优化）**：320+1.5 下复诊材料值列偏窄（60.6–64px），`(100%)` 会在括号内换行；30 天明细行会达到 12–15 行、单行高度约 400px。内容完整、无裁剪、无横向滚动，不影响本次 PASS。

---

## 6. 结论

**三项定向复查全部 PASS。可合 main。**

证据根目录：`verification/review-e2-f0bbec5/`
- `raw/results.json`：AppBar 15 页、visit-pack、焦点环 4 组原始数据
- `raw/visit-pack-rows.json`：42 个字段行逐行可读性数据
- `raw/test-ui-reports.log`、`raw/typecheck.log`、`raw/env.txt`
