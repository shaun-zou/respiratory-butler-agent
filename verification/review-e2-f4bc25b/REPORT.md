# feat/ui-e2 · f4bc25b 最后一次只读复查

> 审查对象：`respiratory-butler-agent` / `feat/ui-e2` / `f4bc25b`（代码 tip）
> 只读范围：未修改 `src/`、`tests/`、配置或既有文档；仅新增本证据目录。
> 方式：生产构建 + 真实 Chrome 157 + CDP；390 / 320 / html 24px（1.5×）逐项实测。
> 结论：**焦点环修复 PASS；E1/E2 回归 PASS；1.5× AppBar 在 390 宽 15/15 PASS，在 320 宽 14/15，复诊材料页 320+1.5 存在 5px 横向溢出（P1）。因此本次不写「可合 main」，需先处理该 P1 或由负责人明确豁免 320+1.5 口径。**

---

## 0. 分支 tip 说明

`git ls-remote` 显示远端 `feat/ui-e2` 当前 tip 为 `fb48f0f`；`f4bc25b` 是其前一条代码提交。两者代码差异仅为 `fb48f0f` 新增 2 张证据图：

```text
docs/ui-v2/evidence-e2/p2-focus-day-primary.png
docs/ui-v2/evidence-e2/p2-focus-night-primary.png
```

本次严格按用户指定，检出并验证 `f4bc25b`（本地临时分支 `review/ui-e2-f4bc25b`），工作区无 `src/`、`tests/`、配置、文档改动。

---

## 1. 总览

| # | 检查项 | 结果 | 说明 |
|---|---|---|---|
| 1 | 主按钮焦点环：日间 `/messages`「调整提醒策略」 | **PASS** | 390 / 320 / 390+1.5 / 320+1.5 共 4 组 |
| 2 | 主按钮焦点环：夜间 `/night`「发送」 | **PASS** | 390 / 320 / 390+1.5 / 320+1.5 共 4 组 |
| 3 | 1.5× AppBar：390 宽 15 页 | **PASS** | 15/15 |
| 4 | 1.5× AppBar：320 宽 15 页 | **FAIL** | 14/15；`/reports/visit-pack` 横向溢出 5px |
| 5 | E1/E2 原有 PASS 项回归 | **PASS** | 焦点环、44pt、夜间、预算刻度、工单「当前」、A4/打印 |
| 6 | 测试 / 验收 / 类型检查 | **PASS** | 135 文件 1907 用例；P0 门禁通过；tsc 0 |

---

## 2. 主按钮焦点环（真实键盘 Tab + 像素取样）

### 2.1 方法

- 真实 Chrome 157.0.8103.38，CDP `Input.dispatchKeyEvent` 发送 Tab（不是脚本 `focus()`）。
- 日间从页面起点 Tab 4 次命中「调整提醒策略」（`A`，StateBlock 主行动）；夜间 Tab 7 次命中「发送」（`BUTTON`）。
- 记录 `getComputedStyle` 的 `outline-width / outline-offset / outline-color / box-shadow`。
- 对按钮元素截图并按 1px 行扫描分类像素；检查环宽、offset 间隙、按钮内侧 8px 是否出现白色。

### 2.2 结果（全部 PASS）

| 场景 | 模式 | 命中元素 | outline | 环像素 | 像素序列（左→右） | 内环 | 判定 |
|---|---|---|---|---|---|---|---|
| 日间 `/messages` | 390 | 调整提醒策略 | 2px / 2px / `rgb(11, 107, 119)` | 2px `rgb(11,107,119)` | brand 2 → white 2 → brand 18 | 无白色 | **PASS** |
| 夜间 `/night` | 390 | 发送 | 2px / 2px / `rgb(125, 211, 252)` | 2px `rgb(125,211,252)` | night-brand 2 → night-bg 2 → brand 20 | 无白色 | **PASS** |
| 日间 `/messages` | 320 | 调整提醒策略 | 2px / 2px / `rgb(11, 107, 119)` | 2px `rgb(11,107,119)` | brand 2 → white 2 → brand 18 | 无白色 | **PASS** |
| 夜间 `/night` | 320 | 发送 | 2px / 2px / `rgb(125, 211, 252)` | 2px `rgb(125,211,252)` | night-brand 2 → night-bg 2 → brand 20 | 无白色 | **PASS** |
| 日间 `/messages` | 390 + 1.5× | 调整提醒策略 | 2px / 2px / `rgb(11, 107, 119)` | 2px `rgb(11,107,119)` | brand 2 → white 2 → brand 27 | 无白色 | **PASS** |
| 夜间 `/night` | 390 + 1.5× | 发送 | 2px / 2px / `rgb(125, 211, 252)` | 2px `rgb(125,211,252)` | night-brand 2 → night-bg 2 → brand 30 | 无白色 | **PASS** |
| 日间 `/messages` | 320 + 1.5× | 调整提醒策略 | 2px / 2px / `rgb(11, 107, 119)` | 2px `rgb(11,107,119)` | 环外 2px、offset 2px、内侧 6px 全 brand | 无白色 | **PASS** |
| 夜间 `/night` | 320 + 1.5× | 发送 | 2px / 2px / `rgb(125, 211, 252)` | 2px `rgb(125,211,252)` | 环外 2px、offset 2px、内侧 6px 全 brand | 无白色 | **PASS** |

补充：
- 所有场景 `outline-style: solid`、`outline-offset: 2px`。
- 所有场景 `box-shadow` / `::before` / `::after` 均不含 `inset`，不存在 `-2px` 内环。
- 日间 offset 间隙为页面/卡片底色（白），属外环 offset 的正常空隙；按钮内侧第 1–8px 始终为 `rgb(11,107,119)`，**没有白色内环**。
- 夜间按钮内侧同样始终为 brand，无白环。

关键截图：
- [日间 390](../screenshots/focus/day-messages-primary-390-element.png)
- [夜间 390](../screenshots/focus/night-send-390-element.png)
- [日间 390+1.5](../screenshots/focus/day-messages-primary-390-f150-element.png)
- [夜间 390+1.5](../screenshots/focus/night-send-390-f150-element.png)
- [日间 320+1.5](../screenshots/focus/day-messages-primary-320-f150-element.png)
- [夜间 320+1.5](../screenshots/focus/night-send-320-f150-element.png)

---

## 3. 1.5× AppBar 回归（15 页）

页面清单与 `tests/ui/ui9-e2.test.ts` 的 `APPBAR_PAGES` 完全一致：

`/reports`、`/reports/morning`、`/reports/metric`、`/reports/trace`、`/reports/visit-pack`、`/messages`、`/sessions`、`/capabilities`、`/readiness`、`/settings/profile`、`/settings/privacy`、`/prewear`、`/disconnect`、`/setup`、`/disclaimer`

### 3.1 判定口径

- `h1` 数量 === 1。
- 可见行数 = `h1` 渲染高度 / `line-height`；`AppBar` 使用 `line-clamp-2`，被裁剪的 Range 行不计入可见行。
- `header` 高度 ≤ 96px。
- `徽标` 不在 `h1` 内。
- `documentElement.scrollWidth <= clientWidth` 且 `main` 无内容溢出。

### 3.2 390 宽 + 1.5×：15/15 PASS

| 页面 | h1 | 数量 | 可见行 | header | 徽标在 h1 外 | 页面宽 | 判定 |
|---|---|---|---|---|---|---|---|
| reports | 周报 | 1 | 1 | 96 | true | 390/390 | PASS |
| reports-morning | 晨间摘要 | 1 | 1 | 96 | true | 390/390 | PASS |
| reports-metric | 指标详情 | 1 | 2 | 96 | true | 390/390 | PASS |
| reports-trace | 依据 | 1 | 1 | 96 | true | 390/390 | PASS |
| reports-visit-pack | 就诊材料 | 1 | 1 | 73 | true | 390/390 | PASS |
| messages | 消息中心 | 1 | 1 | 96 | true | 390/390 | PASS |
| sessions | 会话管理 | 1 | 1 | 96 | true | 390/390 | PASS |
| capabilities | 我能做什么 | 1 | 1 | 96 | true | 390/390 | PASS |
| readiness | 睡前就绪清单 | 1 | 2 | 96 | true | 390/390 | PASS |
| settings-profile | 方案与画像 | 1 | 1 | 96 | true | 390/390 | PASS |
| settings-privacy | 隐私与授权 | 1 | 1 | 96 | true | 390/390 | PASS |
| prewear | 佩戴前卡点 | 1 | 1 | 96 | true | 390/390 | PASS |
| disconnect | 昨夜摘机 | 1 | 1 | 96 | true | 390/390 | PASS |
| setup | 配对与自检 | 1 | 1 | 96 | true | 390/390 | PASS |
| disclaimer | 免责与能力边界 | 1 | 2 | 96 | true | 390/390 | PASS |

### 3.3 320 宽 + 1.5×：14/15 PASS，1 FAIL

| 页面 | h1 | 数量 | 可见行 | h1 宽 | header | 徽标在 h1 外 | 页面宽 | 判定 |
|---|---|---|---|---|---|---|---|---|
| reports | 周报 | 1 | 1 | 48.0 | 96 | true | 320/320 | PASS |
| reports-morning | 晨间摘要 | 1 | 2 | 47.2 | 96 | true | 320/320 | PASS |
| reports-metric | 指标详情 | 1 | 2 | 23.2 | 96 | true | 320/320 | PASS |
| reports-trace | 依据 | 1 | 2 | 23.2 | 96 | true | 320/320 | PASS |
| **reports-visit-pack** | **就诊材料** | **1** | **2** | **65.2** | **73** | **true** | **325/320** | **FAIL** |
| messages | 消息中心 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| sessions | 会话管理 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| capabilities | 我能做什么 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| readiness | 睡前就绪清单 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| settings-profile | 方案与画像 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| settings-privacy | 隐私与授权 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| prewear | 佩戴前卡点 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| disconnect | 昨夜摘机 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| setup | 配对与自检 | 1 | 2 | 65.2 | 96 | true | 320/320 | PASS |
| disclaimer | 免责与能力边界 | 1 | 2 | 47.2 | 96 | true | 320/320 | PASS |

390 标准、320 标准同样均为 15/15 PASS（见 `raw/appbar-summary.json`）。

---

## 4. 缺陷与风险

### P1（阻断 AC-20a 全口径，建议合 main 前修复）

**P1-1 `/reports/visit-pack` 在 320 宽 + 1.5× 字号下横向溢出 5px**

- 现象：`documentElement.scrollWidth = 325`，`clientWidth = 320`；页面可横向滚动 5px。
- 根因定位：`src/app/reports/visit-pack/page.tsx:358-370`
  - 行容器 `label` 为 `flex ... flex-wrap`；
  - 字段名 `span` 为 `shrink-0`，吃掉宽度；
  - 值 `span` 为 `min-w-0 flex-1`，320+1.5 时实际只剩 42px；
  - 值文本 `27/27 晚达标（100%）` 的文本 Range 右边界到 **324.7px**，把整页撑到 325px。
- 证据：
  - [复诊材料 320+1.5 视口](../screenshots/regress/visit-pack-320-f150-overflow-viewport.png)
  - [溢出字段行特写](../screenshots/regress/visit-pack-320-f150-overflow-row.png)
  - `raw/visit-pack-overflow-deep.json`（`ranges[0].right = 324.7`）
- 说明：`npm run acceptance` 的 AC-20a 是静态/汇总口径，未捕获真实浏览器横向滚动；本条以浏览器实测为准。
- 建议：窄屏下让字段名可收缩/换行（如 `min-w-0`、`break-words`），或值列使用 `overflow-wrap:anywhere`；也可在 320+1.5 下把字段名与值改为上下两行。

### P2（不阻断，但建议登记跟进）

**P2-1 320 宽 + 1.5× 下 8/15 页 AppBar 标题被压成 1–2 字/行，标题不完整**

- `reports-metric` / `reports-trace` 的 `h1` 实际宽度仅 **23.2px**，`line-clamp-2` 只能显示约 2 个字（如「指标详情」只显示「指标」）。
- 其余多页 `h1` 宽 47.2–65.2px，4–7 字标题只能显示 2–4 字。
- 根因：`src/components/AppBar.tsx:48-66` 左右两侧均为 `min-w-touch shrink-0`，320+1.5 下「← 晨间摘要」等返回文案与右侧动作占满宽度，中间 `min-w-0 flex-1` 被压到 23–65px。
- 证据：[320+1.5 指标详情顶栏](../screenshots/appbar/320-f150/reports-metric.png)、[320+1.5 复诊材料顶栏](../screenshots/appbar/320-f150/reports-visit-pack.png)。
- 说明：按「最多 2 行」字面口径 PASS（可见行数均为 1–2），但标题可读性明显下降；390+1.5 不受影响（`指标详情` 两行完整）。

### P0

无。主链路、护栏、对话、晨间摘要、夜间通道未发现阻断问题。

---

## 5. E1/E2 原有 PASS 项回归

| 项 | 浏览器实测 | 结果 |
|---|---|---|
| E1-2 焦点环 2px + 2px offset，日间 `rgb(11,107,119)` | 8 组全部命中，像素环宽 2px | PASS |
| E1-2 夜间 `rgb(125,211,252)` | 4 组夜间全部命中 | PASS |
| E1-2 无 `-2px` 内环 / 无白色内环 | `box-shadow` 无 inset；内侧 8px 全 brand | PASS |
| E1-2 120ms 按压态 | `/messages` 主按钮 `transition-duration: 0.12s` | PASS |
| E1 触控 ≥44pt | 夜间「回到对话」44px；1.5× 下主按钮 66px、工单切换 66px | PASS |
| E1-1 圆角/无卡片阴影 | 1.5× 卡片 `border-radius: 15px`（=10px×1.5），`box-shadow: none` | PASS |
| E2-1 15 页 AppBar 统一 | 见 §3 | 390/320 PASS；320+1.5 1 FAIL |
| E2-1 工单切换「当前」+ 2px 竖线 | `aria-pressed=true`、`当前`、`border-left: 2px rgb(11,107,119)` | PASS |
| E2-2 演示控件默认折叠 | `details` 存在且 `open=false`，summary 高 66px（1.5×） | PASS |
| E2-2 消息预算刻度 | 2 段；「共 2 次」；aria-label「今日提醒已用 0 次，剩余 2 次，共 2 次」 | PASS |
| E2-2 复诊 A4 预览 | `max-width: 793.701px`、`A4 · 16mm · 黑白`、`no-print` | PASS |
| E2-2 打印隐藏交互 | 打印媒体下预览 `display:none`，可见按钮 0 个 | PASS |
| 夜间主题 | `body.night-backdrop`、主区 `rgb(11,18,32)`/`rgb(230,234,242)`、无返回链接、页尾「回到对话」 | PASS |
| 夜间对比度 | 正文 15.53:1；muted/surface 7.61:1（均 ≥4.5） | PASS |

> E2 错误态（重试/返回/转人工）本次未注入 API 故障做浏览器复现，由 `tests/ui/ui9-e2.test.ts` 的静态断言 + 全量测试覆盖；本次 tip 仅改焦点环，未触及错误态结构。

---

## 6. 工程门禁

| 命令 | 结果 |
|---|---|
| `npm test --script-shell=/bin/bash` | 135 文件 / 1907 用例全部通过 |
| `vitest run tests/ui` | 31 文件 / 357 用例全部通过 |
| `tsc --noEmit` | exit 0 |
| `tsx scripts/acceptance-report.ts` | P0 门禁通过；AC-16~AC-28 可执行项通过率 1 |
| `next build` | 成功；Next.js 15.5.29；BUILD_ID `kChho2vXIvFZ_hJqdXhgy` |
| 真实浏览器 | Google Chrome 157.0.8103.38（独立 profile，CDP 9333） |

---

## 7. 证据路径

### 原始数据

- `verification/review-e2-f4bc25b/raw/results.json`：焦点环 6 组 + AppBar 60 次 + E1/E2 回归原始结构
- `verification/review-e2-f4bc25b/raw/focus-320-f150.json`：320+1.5 两组焦点环像素明细
- `verification/review-e2-f4bc25b/raw/appbar-summary.json`：AppBar 4 种模式 × 15 页修正汇总
- `verification/review-e2-f4bc25b/raw/inspect-320f150.json`：320+1.5 标题宽度、可见行、溢出明细
- `verification/review-e2-f4bc25b/raw/visit-pack-overflow.json` / `visit-pack-overflow-deep.json`：溢出字段行与文本 Range 坐标
- `verification/review-e2-f4bc25b/raw/test-full.log`、`acceptance.log`、`typecheck.log`、`env.txt`

### 截图

- 焦点环：`verification/review-e2-f4bc25b/screenshots/focus/`
- AppBar 390+1.5：`verification/review-e2-f4bc25b/screenshots/appbar/390-f150/`
- AppBar 320+1.5：`verification/review-e2-f4bc25b/screenshots/appbar/320-f150/`
- E1/E2 回归：`verification/review-e2-f4bc25b/screenshots/regress/`
  - 重点：`visit-pack-320-f150-overflow-row.png`、`reports-metric.png`（320+1.5 标题压缩）

---

## 8. 合入建议

- **焦点环改动本身：PASS，可合。** 本 tip 只改 `globals.css` 的 outline offset 与对应测试，真实 Chrome 下 4 种视口/字号全部满足 2px + 2px、日间/夜间色值正确、无白色内环。
- **E1/E2 既有 PASS 项：未被本次改动破坏。**
- **分支整体：暂不写「可合 main」。** 按 AC-20a「320 宽 + 1.5 倍字号不横向滚动」的完整口径，`/reports/visit-pack` 仍有 P1 级 5px 横向溢出；建议先修 P1-1，再复跑本报告 §3.3 与 §5 即可合入。若负责人确认本次门禁只要求 390+1.5（不含 320+1.5），则可按「PASS（可合 main）」处理，并把 P1-1/P2-1 登记为后续 UI 修复项。
