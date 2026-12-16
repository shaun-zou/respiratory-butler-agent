# UI v2 落地实施计划（文件级）

> 配套文档：[UI-优化方案.md](./UI-优化方案.md) · [ui-prototype-v2.html](./ui-prototype-v2.html)
> 基线：`main` · `6834bbb` · v0.2.2。本计划只列“未来怎么改”，本轮不改任何 `src/` 与 `tests/`。
> 所有新增文案、示例值均为**待审核**；阈值、分档、SA/AR 话术、guard 判定不在改动范围。

---

## 0. 实施前置条件

| # | 条件 | 负责方 | 不满足的后果 |
|---|---|---|---|
| 0.1 | 确认暖灰中性色是否与品牌规范冲突（方案 §7 V1） | 产品/品牌 | B1 需要回退或调整 |
| 0.2 | 确认示例值与新增微文案（V2、V4） | 产品/合规 | 原型可保留，但上线文案未定 |
| 0.3 | 确认 PB-3 分支的改动面与归属 | 团队助理/负责人 | B4 可能与 PB-3 冲突 |
| 0.4 | 本地依赖可安装（`npm install`），可跑 `npm test` | 工程 | 无法做批次门禁 |
| 0.5 | 复诊材料勾选与打印版式口径（V5/V6） | 医学/运营 | B5 的字段顺序可能返工 |

---

## 1. 文件级改造清单

说明：`变更类型` 分为 **Token / 组件 / 页面 / 测试 / 文档**；`依赖` 指必须先完成的项；`冲突` 指 PB-3 或其他并行分支最可能撞车的点。

### 1.1 Token 与全局样式

| 文件 | 变更类型 | 改什么 | 依赖 | 冲突 | 验证 |
|---|---|---|---|---|---|
| `src/app/globals.css` | Token | `@theme` 内**追加** `--color-line-field`、`--color-focus`、`--radius-pill`、`--shadow-bar`、`--shadow-dialog`、`--duration-press`、`--ease-standard`；调整 `canvas/surface-2/line/line-strong/ink-*` 值；`--radius-card` 12→10px、`--radius-control` 10→8px；`text-display` 行高 1.2→1.15、`text-meta` 行高 1.5→1.6 | 0.1 | 高（全站共享） | `npm test --script-shell=/bin/bash`；令牌测试 |
| `src/lib/acceptance/a11y.ts` | Token/测试数据 | 同步 `COLOR_PAIRS` 的 18 组色值为新令牌；**阈值仍 ≥4.5**；新增 `line-field` 的 3:1 非文本对比说明（如需） | 上项 | 中 | `tests/ui/design-tokens.test.ts`、`ui7-polish.test.ts:241-246` |
| `src/app/layout.tsx` | Token | 如需全局 `text-body` 字号/行高变化，仅确认 body 类名不变 | B1 | 低 | 页面快照/手工 |

> 注意：`tests/ui/design-tokens.test.ts:16-60` 会断言令牌**名称**与 `--spacing-*` 具体值，令牌只能增不能改名，间距值不要动。

### 1.2 基础组件

| 文件 | 变更类型 | 改什么 | 依赖 | 冲突 | 验证 |
|---|---|---|---|---|---|
| `src/components/AppBar.tsx` | 组件 | 返回/右侧 action 保持 44pt；夜间变体增加可选 `exitHref`（用于 `/night` 的“回到对话”，默认不渲染）；标题保持 `break-words` | B1 | 中（所有页面） | `tests/ui/components.test.ts:19-42` |
| `src/components/Icon.tsx`（新增） | 组件 | 6–8 个 1.5px 线性图标：铃铛、齿轮、返回、箭头、勾、警示、打印、电话；`aria-hidden` 默认，尺寸 20/24 | B1 | 低 | 手工 + 无 emoji |
| `src/components/cards.tsx` | 组件 | `SummaryCard`：紧凑数值 + 指标名/单位两行、基线对照行、依据入口与主行动同行；`Section`：标题 14px/600 `ink-900` + 上方 1px 分隔线；`ReportFooter` 不变 | B1、Icon | 高（首页/报告） | `components.test.ts:152-183`（保留 `text-display`、`示例数据，待审核`） |
| `src/components/MetricTile.tsx`（新增） | 组件 | 三指标复用：紧凑值 + 指标名/单位两行 + 可选基线/趋势；首页、晨间摘要、指标详情共用 | B1 | 低 | 三页渲染一致 |
| `src/components/ListRow.tsx`（新增） | 组件 | 56pt 行：主/次文案 + 右侧状态 + 箭头；用于待办、能力、设置、消息；选中态用左侧 2px 竖线 + “当前”文字 | B1 | 中（多页） | 44pt/56pt 手工检查 |
| `src/components/StateBlock.tsx` | 组件 | 保持五态语义与文案；增加按压态类、可选 `icon`、loading 骨架在减少动效下静态 | B1 | 中（全站） | `components.test.ts:45-117`（不可去掉 `bg-watch-50`、`text-night`） |
| `src/components/GradeChip.tsx` | 组件 | 仅调整尺寸/间距；**不改** `GRADE_LABEL`、图标与颜色语义 | — | 低 | `components.test.ts:119-138` |
| `src/components/Disclaimer.tsx` | 组件 | `plain` 变体（去掉上边线，用于页首 SA-5）；`urgent` 保持 2px 边框；不改文案 | — | 低 | `decisions-m1.test.ts` |
| `src/components/PlaceholderBadge.tsx` | 组件 | 支持 `size="meta"`，用于块脚；默认文案不变 | — | 低 | `sample-badges.test.ts` |

**不建议新增**：`ChatBubble`、`Sheet`、`Tabs` 等一次性组件。对话消息在页面内用 2 个类即可；设置编辑用原生 `<dialog>` 或行内展开，避免抽象膨胀。

### 1.3 页面

| 文件 | 变更类型 | 改什么 | 依赖 | 冲突 | 验证 |
|---|---|---|---|---|---|
| `src/app/page.tsx` | 页面 | 摘要卡换 `MetricTile`/新 `SummaryCard`；待办/快捷提问/能力入口改 `ListRow`；能力状态文案改用户收益；emoji 换 `Icon`；示例徽标移到块脚；保留骨架、弱网、空态 | B2 | 高 | AC-13；`ui7-polish.test.ts:183-196` |
| `src/app/reports/morning/page.tsx` | 页面 | 自造头部换 `AppBar`；指标名/单位两行；依据入口上移到结论下；块序固定；保留 SA-2/SA-3 | B2 | 中 | AC-09/13/14 |
| `src/app/reports/metric/page.tsx` | 页面 | 头部换 `AppBar`；指标 tab 选中态加粗+下划线+“当前”；趋势图复用 `TrendChart`；14 晚分页（7+7）；依据入口上移 | B2、TrendChart 无需改 | 中 | `ui7-polish.test.ts:262-301` |
| `src/app/chat/page.tsx` | 页面 | SA-1 移出滚动区（sticky）；消息块样式；出口 ≤2；“回到最新”；阶段提示；去掉首字耗时展示；输入 56pt | B2、AppBar | **最高** | AC-01/21/27；`ui7-polish.test.ts:213-217`；`decisions-m1.test.ts` |
| `src/app/night/page.tsx` | 页面 | AppBar 夜间变体（无返回）；整页 night 令牌；答案块 18px；页尾“回到对话”；高危 SA-6 置顶；出口固定 | B2、AppBar `exitHref` | 高 | AC-27；`decisions-m1.test.ts:74-82` |
| `src/app/handoff/page.tsx` | 页面 | 首卡信息收敛；工单切换 44pt 行 + “当前”；留言/回电分区；进度时间线；演示控制折叠；非服务时段不出现“正在转接” | B2 | 高 | AC-15/29；`ui5/ui6` 相关断言 |
| `src/app/reports/visit-pack/page.tsx` | 页面 | 字段整行 `label` 56pt、复选框 20px；吸底导出条；失败兜底块；屏幕端加打印说明；身份脱敏只读 | B2、ListRow 可选 | 中 | AC-31；`ui7-polish.test.ts:98-138`；打印 |
| `src/app/readiness/page.tsx` | 页面 | 头部换 `AppBar`；进度 `x/3` + 3 段形状；3 条清单整行可点；出口顺序；“卡点自查” | B2 | 低 | `ui5-prep-loop.test.ts` |
| `src/app/capabilities/page.tsx` | 页面 | 6 行能力；未开通不灰置、用 `<details>` 说明；删除两段长脚注；保留“首发版本不含” | B2 | 低 | `decisions-m1.test.ts:104-111` |
| `src/app/settings/profile/page.tsx` | 页面 | 分组行式布局；修改/回滚按钮 ≥44pt 宽；编辑区改行内展开或 `<dialog>`；保留理由必填与版本记录 | B2 | 中 | AC-08/11 |
| `src/app/messages/page.tsx` | 页面 | 预算三段刻度 + 文字；历史行式列表；空态两出口；头部换 `AppBar` | B2 | 低 | AC-11；`ui7-polish.test.ts:207-211` |
| `src/app/reports/page.tsx` | 页面 | 头部统一；图表卡间距；页脚保留 | B2 | 低 | AC-16 |
| `src/app/reports/trace/page.tsx` | 页面 | 头部统一；依据条目行式；不可用时出口 | B2 | 低 | AC-14/25 |
| `src/app/prewear/page.tsx`、`using/page.tsx`、`disconnect/page.tsx`、`setup/page.tsx`、`sessions/page.tsx`、`settings/privacy/page.tsx`、`disclaimer/page.tsx` | 页面 | 仅统一头部（`AppBar`）与圆角/间距；不改流程与文案 | B2 | 中 | 各目录测试 |

### 1.4 测试

| 文件 | 变更类型 | 说明 | 注意 |
|---|---|---|---|
| `tests/ui/design-tokens.test.ts` | 测试 | **不需要改**；如果新增令牌，可追加断言 | 不得删除既有断言 |
| `tests/ui/ui7-polish.test.ts` | 测试 | 页面容器/打印/弱网断言保持不变；如新增页面才追加 | 不接受为过测试改断言 |
| `tests/ui/components.test.ts` | 测试 | 组件改造后如新增类名，只追加断言；既有断言（`min-h-topbar`、`bg-night-bg`、`text-display`、`bg-watch-50`）保持 | 若必须改，先评审 |
| `tests/ui/ui7-polish.test.ts` 的 `COLOR_PAIRS` 间接依赖 `src/lib/acceptance/a11y.ts` | 测试数据 | 改色必须同步 `a11y.ts`，否则对比度测试会失真 | 阈值 ≥4.5 不变 |
| 新增 `tests/ui/ui8-v2.test.ts`（可选） | 测试 | 断言：SA-1 在 chat 滚动区外、复诊材料行使用 `<label>`、工单切换含“当前”文字、夜间页含“回到对话” | 只做静态断言，不引新依赖 |

### 1.5 文档

| 文件 | 说明 |
|---|---|
| `docs/ui-v2/UI-优化方案.md` | 本方案 |
| `docs/ui-v2/ui-prototype-v2.html` | 可交互原型 |
| `docs/ui-v2/implementation-plan.md` | 本文件 |
| `docs/CHANGELOG.md`（后续） | 实现批次完成后补 UI-8 条目；本轮不写 |

---

## 2. 批次与依赖图

```
B0 评审（文档）
  │
  ├─ B1 Token（globals.css + a11y.ts）
  │     │
  │     ├─ B2 基础组件（AppBar/Icon/cards/MetricTile/ListRow/StateBlock）
  │     │     │
  │     │     ├─ B3 晨间主线（首页 → 晨间摘要 → 指标详情）
  │     │     ├─ B4 对话与安全（对话 → 夜间 → 转人工）
  │     │     └─ B5 其余页面（复诊/清单/能力/设置/消息）
  │     │
  │     └─ B6 收口（320/1.5 倍/对比度/触控/打印）
  │
  └─ PB-3（如存在）：B1 之后、B2 之前合入；B4 若冲突则后排
```

### 批次门禁

| 批次 | 完成标准 | 命令 |
|---|---|---|
| B1 | 18 组色对 ≥4.5；令牌测试通过；页面视觉无明显跳变 | `npm test --script-shell=/bin/bash` |
| B2 | 组件测试全绿；44pt；夜间变体无返回 | 同上 |
| B3 | AC-09/13/14；320 宽与 1.5 倍手工检查 | `npm test`、`npm run typecheck` |
| B4 | AC-01/15/27/29；夜间仅 3 页可达；SA-1 常驻 | `npm test`、`npm run acceptance` |
| B5 | AC-31/08/11；打印 1–2 页 | `npm test`、`npm run acceptance` |
| B6 | 全量测试 + 验收 + 类型检查 | `npm test`、`npm run acceptance`、`npm run typecheck` |

> 所有 npm 命令加 `--script-shell=/bin/bash`（`.npmrc` 把 script-shell 固定为 Windows `cmd.exe`）。

---

## 3. 设计验收清单

### 3.1 视口与字号

| # | 检查项 | 方法 | 通过标准 |
|---|---|---|---|
| A1 | 390×844 基准 | 原型 / 真机 | 首屏完整露出摘要卡与主行动；三指标同一行；无横向滚动 |
| A2 | 320 宽 | 原型勾选“320 宽”；DevTools 320 | 三指标自动 2+1；按钮文字换行不截断；无横向滚动 |
| A3 | 系统字号 1.5 倍 | 原型勾选“1.5× 字号”；iOS 辅助功能/Android 字体大小 | 不破版、不重叠、不出现 `truncate`；标题最多两行 |
| A4 | 触控 ≥44pt | 原型勾选“显示触控区” | 所有可点元素（含行、chips、返回、关闭、复选框行）热区 ≥44×44 |
| A5 | 输入框 56pt | 原型/页面 | `min-h-input`；键盘弹出不遮挡输入与出口 |

### 3.2 对比度与颜色

| # | 检查项 | 方法 | 通过标准 |
|---|---|---|---|
| B1 | 正文/背景 | `src/lib/acceptance/a11y.ts` 的 `contrastRatio` | 18 组全部 ≥4.5:1 |
| B2 | 输入框/复选框边界 | 实测 `line-field` #8A857B 对白 | ≥3:1（实测 3.67:1） |
| B3 | 焦点环 | 键盘 Tab | 2px + 2px offset，浅色/夜间都可见；禁止 `outline: none` |
| B4 | 颜色不作唯一区分 | 灰度截图 | 档位（✓/!/→ + 文字）、状态（点 + 文字）、选中（竖线 + “当前”）仍可辨 |
| B5 | 夜间对比 | 实测 | `night-text/night-bg` 15.53:1；`night-muted/night-surface` 8.37:1 |

### 3.3 状态

| # | 检查项 | 页面 | 通过标准 |
|---|---|---|---|
| C1 | 空态 | 首页、晨间摘要、指标详情、对话、消息、复诊 | 有说明 + 至少 1 个出口；不写 0 |
| C2 | 加载态 | 首页、晨间摘要、指标详情 | 骨架 300ms 内出现；不出现“请稍候/系统繁忙” |
| C3 | 降级/错误 | 首页、对话、夜间、指标详情 | watch 浅底（不用红色）+ 重试 + 退路 |
| C4 | 部分数据 | 晨间摘要、指标详情 | 只标“基于 N 晚样本”，不出趋势斜率 |
| C5 | 未开通 | 能力清单 | “首发版本不含” + 可展开说明，不灰置不可点 |
| C6 | 依据不全 | 晨间摘要 | 结论不展示 + “查看依据”出口 |

### 3.4 夜间

| # | 检查项 | 方法 | 通过标准 |
|---|---|---|---|
| D1 | 可达性 | 改系统时间或 `APP_NOW` 到 23:30 | 仅 `/chat`、`/night`、`/handoff` 可达；其余 302 到 `/chat?night=1` |
| D2 | 夜间视觉 | 打开 `/night` | 整页 night 令牌，无浅色顶栏；无动画/位移/震动 |
| D3 | 出口 | `/night` | “换个说法 / 转人工”固定；页尾“回到对话”；高危 SA-6 置顶且不缩短 |
| D4 | 不弹窗 | 夜间访问其他页 | 不出现拦截弹窗；对话页插入一句说明 |

### 3.5 打印

| # | 检查项 | 方法 | 通过标准 |
|---|---|---|---|
| E1 | 版式 | 浏览器打印预览（复诊材料） | A4、16mm 页边距、9pt 正文、黑白可读 |
| E2 | 隐藏交互 | 打印预览 | 按钮/输入/导航/未勾选字段不出现 |
| E3 | 分页 | 打印 30 夜种子 | 目标 1–2 页；`break-inside: avoid` 生效 |
| E4 | 声明 | 打印件 | 数据来源与 AI 披露保留；SA-3 仍在最后 |

### 3.6 交互

| # | 检查项 | 通过标准 |
|---|---|---|
| F1 | 按压 | 所有按钮/行有 120ms 底色变化；无位移 |
| F2 | 焦点 | Tab 顺序合理；浮层打开聚焦首个按钮，Esc 关闭，关闭后焦点回到触发元素（`DisclaimerOverlay.tsx:49-59` 已实现） |
| F3 | 滚动 | 对话距底 <80px 自动吸底；否则“回到最新”；不劫持页面滚动 |
| F4 | 分页 | 14 晚“显示更早 7 晚”，`aria-expanded`，不无限滚动 |
| F5 | 展开 | `<details>` summary 44pt；SA/结论/出口不可折叠 |
| F6 | 返回 | 44pt；保留滚动位置与筛选；夜间不出现“看似可回、实际 302” |
| F7 | 减少动效 | 勾选后骨架静态、无 pulse、无过渡；系统设置同样生效 |
| F8 | 无 hover-only | 断网/触屏模拟下所有操作可见可点 |

---

## 4. 回归风险与回滚

| 风险 | 触发点 | 表现 | 应对 |
|---|---|---|---|
| 令牌改值导致全站颜色偏移 | B1 | 卡片/文字对比变化 | 单独 PR；改前留截图；只回退 `globals.css` 与 `a11y.ts` |
| 组件类名被测试锁定 | B2 | `components.test.ts` 失败 | 保留旧类名，新增类只追加；不改测试断言 |
| 对话页结构改动大 | B4 | 出口/SA 行为回归 | 先补静态断言（SA-1 在滚动区外、出口 ≤2），再改样式 |
| 夜间页换 `AppBar` | B4 | 返回消失引发“无法退出” | 页尾“回到对话”必须先于顶栏改造 |
| 复诊材料行改 `label` | B5 | 打印隐藏逻辑失效 | 保留 `print-hide` 类在行上；打印前实测 |
| PB-3 并行 | 全程 | 冲突/重复实现 | B1 先合；B4 后排；每次 rebase 跑全量测试 |
| 1.5 倍字号 | B3–B5 | 指标/按钮换行溢出 | 只用 `auto-fit` + `min-h`；不用固定宽高与 `truncate` |

**回滚粒度**：B1 可单独 revert；B2 按组件 revert；B3/B4/B5 按页面 revert。任何批次都不应同时改 `globals.css` 与页面结构，避免无法定位回归。

---

## 5. 本轮不做（避免范围蔓延）

- 深色模式全站化（M2）。
- 底部 Tab、模块首页、二级菜单。
- 0–100 评分、连续打卡、社交比较。
- 组件库/图标库整包引入。
- 业务口径、阈值、SA/AR 话术、DB schema、`guard/` 判定。
- 真实截图对比：本轮以代码位置为依据；实现批次开始前再补“改前截图”。

---

## 6. 交付物核对

| 交付 | 路径 | 状态 |
|---|---|---|
| 优化方案 | `docs/ui-v2/UI-优化方案.md` | 已完成 |
| 可交互原型 | `docs/ui-v2/ui-prototype-v2.html` | 已完成（6 页 + 状态切换 + 320/1.5×/减少动效/触控调试；已在 Chromium 下按 390、320、150% 三组截图核对，`#visit` 打印为 A4 单页） |
| 实施计划 | `docs/ui-v2/implementation-plan.md` | 本文件 |
| `src/`、`tests/`、`package.json` | — | 未改动 |
| Git | — | 未提交、未推送 |
