# UI E1/E2 定向复验报告（`be3dd69`）

- 复核对象：`respiratory-butler-agent` / `feat/ui-e2` / tip `be3dd69`（`fix(ui-e2): P1 顶栏两行/96px 与徽标外置；夜间·打印·焦点环 P2 收口`）
- 复核范围：只复验上轮报告中的 1 项 P1 与相关 P2（1.5 倍顶栏、夜间 h1/整页深色/夜间错误态、复诊材料打印空分组、焦点环色与主按钮内环）；其余 E1/E2 项沿用上轮结论，本轮不重复判定
- 方式：真实 Google Chrome 157.0.8103.38 + CDP（puppeteer-core 26.3.0），生产构建 `next build` + `next start`；只读，未改 `src/`、`tests/`、配置或文档
- 视口与字号：390×844、320×568；1.5 倍字号通过 CDP `Page.setFontSizes{standard:24}` 实现，实测 `html` 计算字号 24px
- 服务：日间 `:3210`；夜间 `:3211`（`APP_NOW=2026-12-20T23:40:00+08:00`）
- 覆盖：15 个 AppBar 页 × 3 配置 = 45 次页面加载，另加夜间 2 路由 × 3 配置、夜间错误态 2 配置、打印 PDF、焦点/像素取样

## 一、结论

**定向 4 项全部 PASS；无遗留 P0/P1；可合 main。**

- 1.5 倍字号下 15 个 AppBar 页：h1 每页唯一、最多 2 行、顶栏 ≤96px、徽标不在 h1 内、无页面级横向溢出
- 夜间变体有 h1（`sr-only`）、`/night` body 为深色、夜间错误态无浅色岛
- 复诊材料打印件已隐藏空分组标题，PDF 2 页 A4
- 焦点环日间 `brand-700`、夜间 `night-brand`；主按钮内环为 token 色，无白色内环

另附 1 项 P2 口径确认项与 2 项 P3 观察项（均不阻塞本轮定向结论，见第四节）。

## 二、逐项结果

### 2.1 1.5 倍字号下 15 个 AppBar 页（上轮 P1）

| 配置 | 页数 | h1 唯一 | h1 最大行数 | 2 行页 | 文本截断 | 顶栏最大高 | 徽标在 h1 内 | 页面级横向溢出 |
|---|---|---|---|---|---|---|---|---|
| 390×844 @16px | 15 | 15/15 | 1 | — | 0 | 73px | 0 | 0 |
| 320×568 @16px | 15 | 15/15 | 1 | — | 0 | 73px | 0 | 0 |
| 390×844 @24px（1.5×） | 15 | 15/15 | **2** | `/reports/metric`、`/readiness`、`/disclaimer` | 0 | **96px** | 0 | 0 |

- 上轮失败页复测（1.5×，390）：`/reports/metric` 由 5 行 157.2px → **2 行 60px、顶栏 96px**；`/readiness` 4 行 130.2px → **2 行、96px**；`/disclaimer` 4 行 130.2px → **2 行、96px**；`/reports/morning`、`/messages` 3 行 96.6px → **1 行、96px**
- 徽标「示例数据，待审核」在 1.5× 下渲染于 h1 之外（`header > div` 第二行），15 页均无 `span` 落在 h1 内
- 页面级 `documentElement.scrollWidth === innerWidth`：45/45 成立
- 证据：[layout-recheck.json](raw/layout-recheck.json) · [summary.json](raw/summary.json) · 截图 [f24-390-reports-metric.png](screens/f24-390-reports-metric.png)、[f24-390-readiness.png](screens/f24-390-readiness.png)、[f24-390-disclaimer.png](screens/f24-390-disclaimer.png)、[f16-320-reports-metric.png](screens/f16-320-reports-metric.png)

### 2.2 夜间 h1 / 整页深色 / 错误态

| 检查 | 390 @16px | 320 @16px | 390 @24px | 证据 |
|---|---|---|---|---|
| `/night` h1 数量 | 1（`夜间通道`，sr-only 1×1） | 1 | 1 | [night-recheck.json](raw/night-recheck.json) |
| `/chat?night=1` h1 数量 | 1（`对话`，sr-only） | 1 | 1 | 同上 |
| `/night` body 底色 | `rgb(11, 18, 32)` | 同 | 同 | 同上（`night-backdrop`） |
| 夜间浅色岛（面积≥1500px²、亮度>0.7） | 0 | 0 | 0 | 同上 |
| 错误态状态块底色 | `rgb(19, 28, 46)`（`night-surface`） | — | `rgb(19, 28, 46)` | [night-error-f16-390.png](screens/night-error-f16-390.png)、[night-error-f24-390.png](screens/night-error-f24-390.png) |
| 错误态是否出现 watch 浅底 `#fffbeb` | 否 | — | 否 | 同上 |
| 错误态浅色岛 | 0 | — | 0 | 同上 |

- 错误态复现：拦截 `/api/night/answer` 返回 500 → 点「漏气」→ 状态块 `kind=night`（`border-night-line bg-night-surface text-night-text`），出口「重新描述 / 转人工」在 1.5× 下仍完整可见

### 2.3 复诊材料打印空分组

- 屏幕态：`主观记录（默认不勾选）` 3 行全部未勾选 → 整组带 `print-hide`；`使用概况 6/7`、`指标趋势 30/30`、`异常事件 1/1`、`想问医生的问题 1/1` 保留
- 打印态（`emulateMediaType('print')`）：该分组 `display: none`；`打印预览` 整块 `display: none`（`no-print`）
- PDF：**2 页**、`594.96 × 841.92 pts (A4)`、`@page { size: a4; margin: 16mm; }`；`pdftotext` 全文检索「主观记录」「默认不勾选」**均为 0 处**；「使用概况 / 指标趋势 / 异常事件 / 想问医生的问题」正常保留
- 证据：[visit-pack-print.pdf](visit-pack-print.pdf) · [print-recheck.json](raw/print-recheck.json) · [visit-pack-print.txt](raw/visit-pack-print.txt)

### 2.4 焦点环与主按钮内环

| 场景 | 计算值 | 结论 |
|---|---|---|
| 日间文本链接（`/capabilities`「直接打开」） | `solid 2px rgb(11, 107, 119)`，offset `2px` | PASS（`#0b6b77 = brand-700`） |
| 日间主按钮（「去对话」） | `solid 2px rgb(11, 107, 119)`，offset `-2px` | PASS（token 色，内环无白） |
| 夜间次级按钮（「漏气」） | `solid 2px rgb(125, 211, 252)`，offset `2px` | PASS（`#7dd3fc = night-brand`） |
| 夜间输入框 | `solid 2px rgb(125, 211, 252)`，offset `2px` | PASS |
| 夜间主按钮（「发送」） | `solid 2px rgb(125, 211, 252)`，offset `-2px` | PASS（内环天蓝、可见） |

- 内环像素取样（3 倍设备像素，沿按钮中线自外向内）：日间主按钮读到 `#ffffff…#ffffff`（按钮外页面底）后直接进 `#0b6b77`，**内侧无 `#ffffff`**；夜间主按钮读到 `#0b1220`（夜底）后进 `#7dd3fc`，**无白色内环**
- 证据：[focus-recheck.json](raw/focus-recheck.json) · [focus-day-primary-ring-pixels.json](raw/focus-day-primary-ring-pixels.json) · [focus-night-send-ring-pixels.json](raw/focus-night-send-ring-pixels.json) · 截图 [focus-day-link-zoom.png](screens/focus-day-link-zoom.png)、[focus-night-send-zoom.png](screens/focus-night-send-zoom.png)、[focus-day-primary-zoom.png](screens/focus-day-primary-zoom.png)

## 三、上轮问题闭环对照

| 上轮编号 | 问题 | 本轮实测 | 状态 |
|---|---|---|---|
| P1 | 1.5× 顶栏 3–5 行、96.6–157.2px | 最多 2 行、最大 96px、无截断 | 已闭环 |
| P2-1 | 夜间 AppBar 无 h1 | `/night`、`/chat?night=1` 均 1 个 sr-only h1（三配置） | 已闭环 |
| P2-2 | `/night` body 浅色 | body `rgb(11,18,32)`，`night-backdrop` 生效 | 已闭环 |
| P2-4 | 打印残留空标题「主观记录（默认不勾选）」 | 打印 `display:none`，PDF 无该标题，仍 2 页 A4 | 已闭环 |
| P2-5 | 焦点环走 currentColor 而非 token | 稳定态日间 `#0b6b77`、夜间 `#7dd3fc`；主按钮无白内环 | 已闭环（见 O-1/O-3） |
| P2-6 | 夜间错误态浅色 watch 块 | 状态块 `#131c2e`，0 浅色岛 | 已闭环 |

> 上轮 P2-3（1.5× 圆角随 rem 放大）不属本轮定向范围，未复验，结论仍为"待设计口径确认"；P3-1/P3-2 同上轮。

## 四、观察项（不阻塞本轮结论）

### O-1（P2，需口径确认）· 日间主按钮焦点环与按钮同色，键盘聚焦无可见变化

- 实测：日间 `a.bg-brand-700` 聚焦时 `outline-color = rgb(11,107,119)`、按钮 `background = rgb(11,107,119)`，对比 1:1；`outline-offset:-2px` 使环完全落在按钮内，视觉上无可感知焦点指示（见 [focus-day-primary-zoom.png](screens/focus-day-primary-zoom.png)，同排次级按钮「直接打开」的外环清晰可见）
- 夜间主按钮因环色为 `night-brand` 而清晰可见，无此问题
- 与文档冲突：`docs/ui-v2/implementation-plan.md:142` B3 要求「2px + 2px offset，浅色/夜间都可见」；本实现为 `-2px` 且浅色不可见
- 说明：这是「主按钮内环不留白」的直接结果（把内环从白色 currentColor 改为 brand 后，白环消失的同时可见性也消失）。若团队确认"主按钮靠内环同色即视为可见"则接受；否则建议改为外环（offset `2px`）或双环
- 影响面：`/capabilities`「去对话」、`/handoff`「确认并转人工」等所有 `bg-brand-700` 关键 CTA（日间）

### O-2（P3）· 1.5× 下「示例数据，待审核」徽标底边被 96px 上限裁掉约 5px

- 实测（390×844 @24px，`/reports`）：header 高 96px、`scrollHeight 107px`；徽标 rect `102–137px`，`elementFromPoint(195,133)` 返回 `MAIN`，即 132px 以下被 `overflow-hidden` 裁掉；徽标文字完整可读，仅底部内边距与下边框被裁
- 证据：[f24-390-badge-zoom.png](screens/f24-390-badge-zoom.png)、[f24-390-header-zoom.png](screens/f24-390-header-zoom.png)、[layout-recheck.json](raw/layout-recheck.json)
- 备注：这是"顶栏 ≤96px"与"徽标外置"共同作用的结果，不违反本轮判据；若介意观感可把徽标行改为不占顶栏高度（如叠在标题行右侧）

### O-3（P3）· 非主按钮/输入框焦点环首帧为 currentColor，120ms 后稳定为 token

- 实测（`/night`）：「漏气」聚焦首帧 `outline-color = rgb(230,234,242)`（`night-text`），约 120ms 后变 `rgb(125,211,252)`；「夜间可以做什么」同（首帧 `rgb(224,233,243)`）
- 主按钮已预置 token（「发送」首帧即 `rgb(125,211,252)`），无瞬态；日间文本链接首帧为 `ink-700`，之后变 `brand-700`
- 评价：夜间首帧为浅灰蓝而非纯白，且是环色渐变、不是整块白底闪；可见性不受影响。若要求"环色即 token"可在 `globals.css` 为次级控件预置 `outline-color`

## 五、证据索引

- 环境与配置：[env.json](raw/env.json)（commit `be3dd696…`、BUILD_ID `zNZkQA83G293JlsRgoxs9`、Chrome/Node/npm 版本、三配置）
- 汇总：[summary.json](raw/summary.json)
- 布局：45 次加载原始数据 [layout-recheck.json](raw/layout-recheck.json)；截图 `screens/f24-390-*.png`（15 张）、`screens/f16-320-*.png`（15 张）
- 夜间：[night-recheck.json](raw/night-recheck.json)；截图 [night-f24-390-night.png](screens/night-f24-390-night.png)、[night-f16-320-chat.png](screens/night-f16-320-chat.png)、[night-error-f24-390.png](screens/night-error-f24-390.png)
- 打印：[visit-pack-print.pdf](visit-pack-print.pdf)、[print-recheck.json](raw/print-recheck.json)、[visit-pack-print.txt](raw/visit-pack-print.txt)
- 焦点：[focus-recheck.json](raw/focus-recheck.json)、像素行 [focus-day-primary-ring-pixels.json](raw/focus-day-primary-ring-pixels.json) / [focus-night-send-ring-pixels.json](raw/focus-night-send-ring-pixels.json)、截图 `screens/focus-*.png`

## 六、复核边界

- 只读复验：未修改 `src/`、`tests/`、配置或文档；工作树在 `/tmp/ui-e2`（分支 `review/ui-e2-be3dd69`，HEAD `be3dd69`），工作区仓库 `respiratory-butler-agent-05zlp3id` 保持原分支、无改动
- 验收以真实浏览器实测为准，未采用 `npm test`/静态断言（本轮不涉及判定语义）
- 临床阈值、AR/SA 话术、夜间错误态与焦点环可见性的取舍属负责人决策；O-1 为设计口径冲突，已如实记录并给出证据，不自行裁定
