# 呼吸健康私人管家 · UI E1/E2 独立交互复核报告

- 复核对象：`respiratory-butler-agent` / `feat/ui-e2` / tip `afad0b8`（基于 `main` `0b1a844`）
- 复核方式：真实 Google Chrome 157.0.8103.38 + CDP（puppeteer-core 26.3.0），生产构建 `next build` + `next start`；只读，未改 `src/`、`tests/`、配置或文档
- 视口与字号：390×844、320×568；Chrome 默认字号 16px（1×）与 24px（1.5×，实测 `html` 计算字号 24px）
- 服务：日间 `:3210`；夜间守卫 `:3211`（`APP_NOW=2026-12-20T23:40:00+08:00`）
- 覆盖：21 条路由 × 3 组配置，共 55 次页面加载 + 交互脚本 + 打印 PDF
- 环境原始信息：[env.json](raw/env.json) · 汇总数据：[summary.json](raw/summary.json)

## 一、结论

E1/E2 的主体行为与文档一致：圆角三档、卡片无阴影、按压/焦点、44pt/56pt、无页面级横向溢出、AppBar 统一与 h1 唯一（E2 清单页）、工单选中态、错误态三出口、演示区折叠、2 段消息预算、A4 预览与 2 页打印件均通过。

**不通过 1 项（P1）**：1.5× 字号下 AppBar 标题折成 3–5 行、顶栏高 96.6–157.2px，违反《实施计划》A3「标题最多两行」。

另有 6 项 P2、2 项 P3 观察项（不改变上述主体结论）。按团队规则，P1 需先纠偏，再继续开发。

## 二、失败项与最小复现

### FAIL-1（P1）· 1.5× 字号下 AppBar 标题 3–5 行，顶栏 96.6–157.2px

- 复现：
  1. 将 Chrome 默认字号设为 24px（设置 → 外观 → 字号；或 profile `webkit.webprefs.default_font_size=24`）
  2. 视口 390×844，打开 `http://127.0.0.1:3210/reports/metric`
  3. 观察顶栏：`指标详情` + `示例数据，待审核` 被挤成 5 行；顶栏高度 157.2px（1× 时 48px）
- 实测（390×844 / 24px 根字号）：

| 页面 | h1 文本 | h1 高 / 行高 | 行数 | header 高 |
|---|---|---|---|---|
| `/reports/metric` | 指标详情示例数据，待审核 | 156.2 / 33.6 | 5 | 157.2 |
| `/readiness` | 睡前就绪清单示例数据，待审核 | 129.2 / 33.6 | 4 | 130.2 |
| `/disclaimer` | 免责与能力边界示例数据，待审核 | 129.2 / 33.6 | 4 | 130.2 |
| `/reports/morning` | 晨间摘要示例数据，待审核 | 95.6 / 33.6 | 3 | 96.6 |
| `/messages` | 消息中心示例数据，待审核 | 95.6 / 33.6 | 3 | 96.6 |

- 期望：标题 ≤2 行（《实施计划》A3），顶栏保持 48px 档位
- 根因定位：
  - `src/components/AppBar.tsx:53`：标题 h1 使用 `min-w-0 flex-1 break-words`，无最大行数/截断策略
  - 各页把 `PlaceholderBadge` 放进 h1（如 `src/app/reports/metric/page.tsx:70-76`），徽标文本参与换行
  - `src/app/reports/metric/page.tsx:78-80` 同时有较长返回文案「晨间摘要」与右侧「周报」，1.5× 下标题列被压到很窄
- 证据：[f24-390-metric.png](screens/f24-390-metric.png) · [layout-f24-390.json](raw/layout-f24-390.json)（`metric.headers[0].rect.h=157.2`） · [night-and-press.json](raw/night-and-press.json)（`appbar15`）

## 三、E1 核对清单

| # | 检查项 | 结果 | 级别 | 证据 / 说明 |
|---|---|---|---|---|
| E1-1 | 卡片圆角 10px | PASS（1×/320） | P2 | 390/320 实测卡片 `10px`（74 个实例）、控件 `8px`（119 个）、胶囊全圆（43 个）；1.5× 下随 rem 变为 `15px/12px`（P2-3） |
| E1-2 | 卡片无阴影 | PASS | — | 三组配置下 `.rounded-card` 的 `box-shadow !== none` 实例数均为 0 |
| E1-3 | `ink-500` 只出现在禁用态 | PASS | P3 | 可交互元素使用 `#667085` 的数量为 0；仅对话历史 2 个只读出口 span 使用（无 href/onClick/tabindex，等效不可用），对白 5.38:1 |
| E1-4 | 关键按钮/链接按压态 | PASS | — | 6/6 实测 120ms 背景或透明度变化，`transform` 均为 `none`（无位移） |
| E1-5 | `focus-visible` 可见 | PASS | P2 | 日间 8 次 Tab / 夜间 6 次 Tab 均为 2px solid + 2px offset，无 `outline:none`；颜色计算值走 currentColor/Chrome ring 而非 token（P2-5），但可见 |
| E1-6 | 夜间焦点环不闪白 | PASS | — | `/night` 聚焦输入/按钮时背景保持 `rgb(19,28,46)`，环为浅色可见；`/chat?night=1` 无白色背景元素 |
| E1-7 | 44pt 触控 | PASS | — | 390/320/1.5× 下可见 `a/button/input/select/textarea/summary` 中 `<44×44` 的数量为 0（复选框本体 20px，但整行 label 为 44pt 可点） |
| E1-8 | 56pt 输入 | PASS | — | 首页、对话、夜间主输入框 `min-height: 56px`；其余表单控件 44px |
| E1-9 | 无横向溢出 | PASS | P3 | 21 路由 × 3 配置 `documentElement.scrollWidth === innerWidth`；`/data-status` 320 宽表格在 `overflow-x-auto` 容器内滚动（P3-1） |
| E1-10 | 夜间主题与出口 | PASS | P2 | `/night` 主体 `rgb(11,18,32)`、无返回、页尾「回到对话」44px；`/chat?night=1`、`/handoff` 夜间变体均无白底；body 底色见 P2-2 |
| E1-11 | 1.5× 字号不破版 / 标题≤2 行 | **FAIL** | **P1** | 标题 3–5 行，顶栏 96.6–157.2px；见 FAIL-1 |

## 四、E2 核对清单

| # | 检查项 | 结果 | 级别 | 证据 / 说明 |
|---|---|---|---|---|
| E2-1 | 14 页面 AppBar 统一且 h1 唯一 | PASS | P2 | E2 清单 15 页全部 1 个 h1、无自造 header；全站 19 页使用同一 AppBar 日间变体，首页为问候语自定义 header（设计如此）；`/night` 与 `/chat?night=1` 的 night 变体无 h1（P2-1） |
| E2-2 | 工单选中项「当前」+ 左侧竖线 + `aria-pressed` | PASS | — | 3 张工单：选中项 `aria-pressed=true`、含「当前」、`border-left 2px rgb(11,107,119)`；未选中 `1px`；行高 44px |
| E2-3 | 睡前页「不舒服」 | PASS | — | 顶栏右侧「不舒服」，`aria-label=戴着不舒服怎么办`，`href=/prewear`，44×44；页面正文不含「卡点」 |
| E2-4 | 能力/睡前清单/设置-画像错误态三出口 | PASS | — | 三页拦截 API 500 后均出现「重试」（60×44）、「返回…」（90×44）、「转人工」（44×44） |
| E2-5 | 转人工演示区默认折叠 | PASS | — | `<details open=false>`；`checkVisibility=false`；summary 44px；折叠内「坐席接起」不显示 |
| E2-6 | 消息预算 2 段刻度且同源 | PASS | — | 刻度 2 段；文案「还可提醒 2 次（共 2 次）」；`aria-label` 含「共 2 次」；`/api/messages` 返回 `limit=2, used=0, remaining=2`；页面段数取 `data.budget.limit` |
| E2-7 | 复诊材料 A4 预览真实字段、整块 `no-print` | PASS | — | 预览 38 个真实字段、无骨架；`section.no-print`；打印媒体下 `display:none` |
| E2-8 | 打印件 A4 1–2 页 | PASS | P2 | PDF 2 页、`594.96×841.92pt`、`@page A4/16mm`、正文 12px=9pt；预览/按钮/未勾选行均不打印；空白标题见 P2-4 |

## 五、P2 / P3 观察项（建议纠偏或确认口径，不阻塞主体结论）

### P2-1 · 夜间变体 AppBar 无 h1
- `/night`、`/chat?night=1` 的 `h1` 数量为 0；night 分支只渲染「夜间 + 时间」两个 span。
- 根因：`src/components/AppBar.tsx:29-38`。
- 影响：屏幕阅读器缺失页面标题；与「h1 唯一」的字面要求存在偏差。
- 证据：[layout-f16-390.json](raw/layout-f16-390.json)（night `h1=[]`）、[interactions.json](raw/interactions.json)（`night.before.h1=0`）、[night-chat.png](screens/night-chat.png)

### P2-2 · `/night` 只给 `main` 夜间底，body 仍是浅色
- 实测 `main=rgb(11,18,32)`，`body=rgb(246,247,249)`；`/chat?night=1` 与 `/handoff` 会加 `night-backdrop`，`/night` 不会。
- 影响：移动端回弹/宽视口两侧会露出浅色画布，存在“闪白”风险。
- 证据：[night-2340.png](screens/night-2340.png)、[night-and-press.json](raw/night-and-press.json)（`chatNight.bodyBg` vs `/night`）

### P2-3 · 1.5× 字号下圆角随 rem 放大
- 令牌 `--radius-card: 0.625rem`、`--radius-control: 0.5rem`（`src/app/globals.css:70-71`）；24px 根字号下计算为 `15px/12px`，与「卡片 10px / 控件 8px」的字面值不一致。
- 影响：视觉圆角比规范更圆，未见破版；需设计口径确认“随字号缩放”是否允许。
- 证据：[summary.json](raw/summary.json)（`e1.radii.f24-390`）

### P2-4 · 打印件残留空标题「主观记录（默认不勾选）」
- 打印 PDF 第 2 页出现该标题，但其下 3 个字段默认未勾选、均被 `print-hide`，纸面为空组。
- 根因：打印版遍历全部 `pack.sections`（`src/app/reports/visit-pack/page.tsx:338-343`），未像屏幕预览 `printedSections`（同文件 `91-97`）那样过滤空组；字段行被 `print-hide` 隐藏，标题仍在。
- 影响：打印件出现内部勾选说明与空段，给医生的材料不干净。
- 证据：[visit-pack-print.pdf](visit-pack-print.pdf) · `pdftotext` 结果见 [visit-pack-print-text-sample.txt](raw/visit-pack-print-text-sample.txt)（第 55 行附近）

### P2-5 · 焦点环颜色未按 token 生效
- 计算值 `outline: solid 2px` + `2px` offset 正确，但 `outline-color` 为 currentColor/Chrome focus ring（主按钮内环白色，深色文字链接为深灰），不是 `--color-brand-700`；夜间为浅色。
- 影响：环仍可见（放大截图可见外环），但品牌色/夜间 brand 未兑现；若后续换成纯白底卡片需复核对比度。
- 证据：[focus-primary-button-zoom.png](screens/focus-primary-button-zoom.png)、[interactions.json](raw/interactions.json)（`focusDay`）、[night-2340-focus.png](screens/night-2340-focus.png)

### P2-6 · 夜间错误态出现浅色 watch 块
- 拦截 `/api/night/answer` 返回 500 后，`/night` 的降级块为 `bg-watch-50 rgb(255,251,235)`，在夜底上形成明显浅色岛。
- 说明：C3 要求降级用 watch 浅底（不用红），D2 要求整页夜间；两条口径在夜间错误态冲突，需负责人确认取舍。
- 证据：[night-error-state.png](screens/night-error-state.png)

### P3-1 · 320 宽 `/data-status` 能力矩阵第 5 列需横向滚动
- 表格 `min-w-[320px]` 位于 `overflow-x-auto` 内，页级无溢出；320 宽下「压力」列在容器外（`right≈375.9`），无滚动提示。
- 证据：[f16-320-data-status.png](screens/f16-320-data-status.png)、[layout-f16-320.json](raw/layout-f16-320.json)（`data-status.overflowRight`）

### P3-2 · 夜间守卫使用 307 而非文档写的 302
- 实测 `/`、`/reports`、`/messages`、`/settings/profile` 均 `307 → /chat?night=1`，`/chat`、`/night`、`/handoff` 为 200。
- 说明：307 与 302 同为临时重定向，行为等价；仅为文档字面差异。

## 六、证据索引

### 原始数据
- [env.json](raw/env.json)：分支、tip、构建号、Chrome/Node 版本、服务与字号配置
- [summary.json](raw/summary.json)：E1/E2 关键实测值汇总
- [layout-f16-390.json](raw/layout-f16-390.json) / [layout-f16-320.json](raw/layout-f16-320.json) / [layout-f24-390.json](raw/layout-f24-390.json)：逐路由 h1、header、圆角、阴影、ink-500、触控、溢出、截断
- [interactions.json](raw/interactions.json)：对话历史只读出口、焦点、按压、工单、演示折叠、预算、A4 预览、错误态、夜间
- [night-and-press.json](raw/night-and-press.json)：夜间守卫后页面、1.5× AppBar 行数、补充按压
- [visit-pack-print.pdf](visit-pack-print.pdf) + [visit-pack-print-text-sample.txt](raw/visit-pack-print-text-sample.txt)：A4 2 页打印件与文本抽取

### 关键截图
- 失败项：[f24-390-metric.png](screens/f24-390-metric.png)（1.5× 顶栏 5 行）、[f24-390-morning.png](screens/f24-390-morning.png)（3 行）
- 工单选中/演示折叠：[f16-390-handoff-tickets.png](screens/f16-390-handoff-tickets.png)
- 消息预算：[f16-390-messages-budget.png](screens/f16-390-messages-budget.png)
- 睡前「不舒服」：[f16-390-readiness.png](screens/f16-390-readiness.png)
- 错误态：[error-_capabilities.png](screens/error-_capabilities.png)、[error-_readiness.png](screens/error-_readiness.png)、[error-_settings_profile.png](screens/error-_settings_profile.png)
- 夜间：[night-2340.png](screens/night-2340.png)、[night-chat.png](screens/night-chat.png)、[night-handoff.png](screens/night-handoff.png)、[night-error-state.png](screens/night-error-state.png)
- 焦点：[focus-primary-button.png](screens/focus-primary-button.png)、[focus-primary-button-zoom.png](screens/focus-primary-button-zoom.png)、[night-2340-focus.png](screens/night-2340-focus.png)
- 320 宽：[f16-320-data-status.png](screens/f16-320-data-status.png)、[f16-320-home.png](screens/f16-320-home.png)
- 全路由截图：`screens/f16-390-*.png`、`screens/f16-320-*.png`、`screens/f24-390-*.png`

## 七、复核边界与声明

- 本次为独立浏览器实测，未采用 `npm test`/静态断言作为验收依据；构建、启动、数据初始化均在本任务沙箱完成。
- 未修改 `src/`、`tests/`、配置文件或文档；复核在 `/tmp/ui-e2` 工作树进行，报告与证据写入本工作区 `review-artifacts/e2-ui/`。
- 临床阈值、AR/SA 话术、夜间错误态口径等医学/合规决策不在本次自行裁定范围；P2-6 需负责人确认。
