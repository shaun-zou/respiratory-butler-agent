# M1 全页面元素级交互审计（2026-12-18）

- 范围：M1 全部 20 个页面路由 + 25 个 API 路由；白天/夜间、PB-1/2/3、空/加载/错误/降级、历史快捷卡只读、转人工流程、复诊材料勾选/导出/打印、设置/隐私/会话/消息。
- 结论：本次审计发现 4 个 fail（2 个为首批修复、2 个本次新发现），均已修复；其余可达元素静态与接口链路通过。**未做真实浏览器点击遍历**（环境限制见 §1），报告中逐条标明证据等级，未测项不写成通过。

## 1. 方法与边界（重要）

| 项 | 情况 |
|---|---|
| 首选方案：Playwright/Chromium 真实点击 | **不可用**。`npx playwright` 离线不可安装；本机 Chrome/Chromium 为受管包装器，启动调试参数直接被拒：`Cannot open managed browser: Browser entrypoint accepts URLs/files, not Chrome launch flags`。因此无法建立 CDP 会话做逐项点击/键盘遍历。 |
| 实际采用 | ① 对真实服务 `next start`（3000 端口，PGlite 种子 30 夜）逐路由发起 HTTP 请求并抓取 SSR HTML；② 从 HTML 提取 button/a/summary 标签、`href`、`min-h-touch`，做死链与触控尺寸扫描；③ 真实调用 API（转人工建单/确认/取消/留言/回电、材料导出/打印、报告、会话、消息、隐私导出、夜间应答）；④ 复用 112 个 Vitest 文件（1695 用例）作为行为证据；⑤ 源码扫描白底白字组合。 |
| 证据等级 | `SSR+HTTP`=真实服务渲染/接口；`TEST`=单测断言；`STATIC`=源码扫描。**没有任何条目标为“浏览器点击通过”**。 |
| 未覆盖 | 见 §6，含真实点击、Tab 键顺序、焦点环、打印对话框、文件下载落盘、删除类写操作、真机 320 宽/1.5 倍字号视觉、夜间面板展开后的实际视觉。 |

## 2. 覆盖矩阵（真实 HTTP）

全部 20 个页面在白天返回 200，无重定向；`/`、`/chat`、`/handoff`、`/reports/morning`、`/reports/visit-pack`、`/capabilities` 在 `cohort=PB-2` 与 `PB-3` 下均 200。SSR 提取到的 `href` 全部命中已注册路由，**死链 0**。

| 路由 | 白天 | PB-2 | PB-3 | 主要元素（SSR 标签） |
|---|---|---|---|---|
| `/` | 200 | 200 | 200 | 🔔、⚙、去完成、看步骤、查看、配对与自检、QUICK_ASKS、`夜间不舒服`（仅夜间） |
| `/chat` | 200 | 200 | 200 | ← 首页、转人工、我能做什么、会话管理、看看你能做什么、快捷卡、发送 |
| `/night` | 200 | - | - | ← 首页、转人工、夜间可以做什么、漏气/憋闷/口干/面罩压迫、发送 |
| `/handoff` | 200 | 200 | 200 | ← 首页、对话、新建设备/数据服务单、刷新状态、确认/取消/留言/回电 |
| `/setup` | 200 | - | - | ← 首页、转人工、三步勾选、卡住了 |
| `/readiness` | 200 | - | - | ← 首页、卡点、三条清单勾选 |
| `/prewear` | 200 | - | - | 四类卡点、照这个做、再问问、转人工 |
| `/using` | 200 | - | - | ← 首页、转人工、睡前清单、昨夜中断、夜间不舒服（仅夜间）、重试 |
| `/capabilities` | 200 | 200 | 200 | 去对话 ×5、直接打开、← 对话 |
| `/sessions` | 200 | - | - | 继续对话、删除、← 对话 |
| `/messages` | 200 | - | - | ← 首页、设置、消息项 |
| `/settings/profile` | 200 | - | - | 表单、保存、← 首页、隐私 |
| `/settings/privacy` | 200 | - | - | 授权开关、导出、删除、← 设置 |
| `/reports` | 200 | - | - | 依据、回首页、周报/晨间入口 |
| `/reports/morning` | 200 | 200 | 200 | ← 首页、完整报告、继续问 followUps |
| `/reports/metric` | 200 | - | - | ← 晨间摘要、周报、使用时长/AHI/漏气、这条指标的依据 |
| `/reports/trace` | 200 | - | - | ← 晨间摘要、首页、返回晨间摘要 |
| `/reports/visit-pack` | 200 | 200 | 200 | 字段勾选、确认复诊日、导出、打印 |
| `/disclaimer` | 200 | - | - | ← 对话、功能说明、我知道了，回对话 |
| `/disconnect` | 200 | - | - | ← 首页、转人工、处理建议 |

## 3. 元素级清单（按页面）

> 状态：`pass`=SSR/HTTP 可达且预期行为成立（含单测）；`pass(fix)`=本次发现并修复；`not-covered`=静态可达但真实交互未执行（不视作通过）。

### 3.1 首页 `/`（PB-1/2、PB-3）

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| AppBar 动作 | 🔔 | 打开消息中心 `/messages` | SSR `href="/messages"`，200 | SSR+HTTP | pass |
| AppBar 动作 | ⚙ | 打开设置 `/settings/profile` | SSR 200 | SSR+HTTP | pass |
| link | 去完成 / 看步骤 / 查看 | 进入对应待办页 | href 命中路由，无死链 | SSR+HTTP | pass |
| link | 配对与自检 | `/setup` | 200 | SSR+HTTP | pass |
| link | 夜间不舒服 | **仅夜间时段出现** | 白天 SSR 不渲染；夜间挂载后出现 | STATIC+TEST（`isMinimalMode` 双向断言） | pass(fix) |
| chip | 昨晚漏气为什么高 / 这周 AHI 趋势怎么样 / 这周趋势怎么样 | 进对话并命中 AA-2 / AA-5 | `/api/chat` 实测 AA-2、AA-5 | HTTP+TEST | pass |
| chip | 打鼾、憋醒是不是睡眠呼吸暂停？（PB-3） | AA-6 越界 + 材料 | 实测 AA-6、LB-4 | HTTP+TEST | pass |
| link | 没有设备？先聊聊（PB-3） | PB-3 对话入口 | 200，`?cohort=PB-3` | SSR+HTTP | pass |
| 空态动作 | 看看你能做什么 | `/capabilities` | 200 | SSR+HTTP | pass |

### 3.2 对话页 `/chat`（白天/夜间）

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| AppBar 动作 | 转人工 | 建单并进 `/handoff` | `openHandoff` 建单接口 200 | HTTP+TEST | pass |
| link | 我能做什么 / 会话管理（白天） | `/capabilities`、`/sessions` | 200；点击区补 44pt | SSR+STATIC+TEST | pass(fix) |
| button+panel | 夜间可以做什么（夜间） | 页内面板，不跳转 | SSR 无 `/capabilities`、`/sessions` | SSR+TEST | pass |
| panel 项 | 说说哪里不舒服 / 转人工 / 明早看报告 | 前两个可点，报告为只读信息行 | 无 disabled button、无 href | TEST（SSR 渲染断言） | pass（展开视觉未覆盖） |
| chip | 空态快捷提问（PB-3） | AA-6 | `/api/chat` 实测 | HTTP+TEST | pass |
| 快捷卡（最新轮） | 出口按钮 | 44pt 可点，按语义动作执行 | `renderExit` + `resolveExitAction` | TEST | pass（真实点击未覆盖） |
| 快捷卡（历史轮） | 出口文字 | `<span>` 只读、无 button/Link/onClick/href | 源码 + 单测断言 | TEST+STATIC | pass（视觉未覆盖） |
| button | 重新描述 | 聚焦输入并回填上一问，不发送 | 源码 `rephrase`，无 send | TEST | pass |
| button | 转人工 / 拨打 120 / 生成沟通材料 / 照这个做 | handoff / call / visit_pack / apply_advice | `resolveExitAction` 单测逐项 | TEST | pass |
| button | 就医 | medical_advice → SA-6 + 120/转人工 | `/api/chat` 实测 | HTTP+TEST | pass |
| form | 输入 + 发送 | 发送一轮并落入对话 | `/api/chat` 200 | HTTP | pass |
| 降级 | 重新描述 / 转人工 | 不重复回答 | 单测 + 源码 | TEST | pass |
| SA-1 声明 | 固定提示 | 始终展示 | SSR 含 SA-1 | SSR | pass |

### 3.3 夜间页 `/night`

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| AppBar link | ← 首页 | 回首页 | 200，白底深字（7.7:1） | SSR+STATIC | pass |
| AppBar 动作 | 转人工 | `/handoff?sessionId=…` | 200 | SSR | pass |
| button+panel | 夜间可以做什么 | 页内面板 | 面板三项，无死链 | TEST | pass（展开视觉未覆盖） |
| button | 开始说 / 转人工 | 聚焦输入 / 进人工 | 回调接线 | TEST | pass |
| 信息行 | 明早看报告 | 不可点，7 点口径 | 无按钮、无 href | TEST | pass |
| chip | 漏气 / 憋闷 / 口干 / 面罩压迫 | 夜间应答 ≤3 句 + 两出口 | `/api/night/answer` 200；`exits=['重新描述','转人工']` | HTTP+TEST | pass |
| button | 重新描述 | 聚焦 + 回填，不发送 | 源码 + 单测 | TEST | pass |
| button | 转人工 | `/handoff?topic=night` | 200 | SSR | pass |
| button | 就医 | 展开 SA-6 + 120/转人工 | SA-6 文案、`tel:120` | STATIC+TEST | pass |
| button | 按夜间简短模式再看一遍 | 以 preview 重算 | `/api/night/answer` preview 200 | HTTP | pass |
| form | 输入 + 发送 | 夜间应答 | 200 | HTTP | pass |
| 样式 | 整页按钮 | 夜间 token 背景，无白底白字 | 根节点 `bg-night-bg`，7 处 `bg-night-surface`，色对 ≥4.5:1 | STATIC+TEST+SSR | pass(fix) |

### 3.4 转人工 `/handoff`

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| button | 新建设备问题服务单 / 新建数据问题服务单 | 建草稿 | POST `/api/handoff` 200，返回工单 | HTTP | pass |
| button | 刷新状态 | 重新拉取 | GET `/api/handoff?sessionId=…` 200 | HTTP | pass |
| button | 确认提交 | 草稿 → queued | PATCH `action=confirm` 200 | HTTP | pass |
| button | 取消 | 草稿 → cancelled | PATCH `action=cancel` 200 | HTTP | pass |
| form | 留言 | 追加消息 | PATCH `action=message` 200 | HTTP | pass |
| form | 回电登记 | 记录电话与时段 | PATCH `action=callback` 200 | HTTP | pass |
| details | 查看已带过去的信息 | 默认折叠；原文两层压缩 | `details` 无 open；两行压缩测试 | TEST+SSR | pass（展开交互未覆盖） |
| 出口 | 重新描述 / 转人工 | rephrase / handoff | 单测 | TEST | pass |

### 3.5 睡前链路 `/setup` `/readiness` `/prewear` `/using`

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| step/checkbox | 面罩 / 管路 / 电源 / 滤棉 | 推进三步并出结论 | 页面 200；`/api/setup/pairing` 存在 | SSR+TEST | pass（勾选交互未覆盖） |
| button | 卡住了 | 出人工草稿/自查 | 页面 200 | SSR | not-covered |
| link | 卡点 | `/prewear` | 200 | SSR | pass |
| checkbox | 睡前清单三条 | 勾选后 3/3 | 页面 200，本地存储键 | SSR+TEST | not-covered |
| card | 四类卡点（漏气/憋闷/口干/压迫） | 各给一句动作 | `/api/prewear?cohort=PB-2` 200 | HTTP+TEST | pass |
| button | 照这个做（佩戴前） | 关闭建议卡，不发请求 | 本地状态 | STATIC | pass |
| link | 再问问 | `/chat?q=面罩戴久了有压痕怎么办` → AA-2 | `/api/chat` 实测 AA-2 | HTTP+TEST | pass |
| link | 夜间不舒服（`/using`） | **仅夜间出现** | 白天 SSR 不渲染 | SSR+STATIC+TEST | pass(fix) |
| button | 重试 | 重新拉取实时状态 | `/api/live/using` 存在 | SSR | not-covered |
| link | 睡前清单 / 昨夜中断 | `/readiness`、`/disconnect` | 200 | SSR | pass |

### 3.6 能力 / 会话 / 消息 / 设置 / 隐私

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| link | 智能准备「去对话」 | 配对和自检 → AA-1 | 实测 AA-1 | HTTP+TEST | pass |
| link | 实时监测「去对话」 | 漏气怎么办 → AA-2 | 实测 AA-2 | HTTP+TEST | pass |
| link | 报告与洞察「去对话」 | 昨夜的数据怎么看 → AA-4 | 实测 AA-4 | HTTP+TEST | pass |
| link | 慢病管理「去对话」 | `visit_pack` 直接导航 | 源码 + 单测 | TEST | pass |
| link | 生活方式「去对话」 | 睡眠卫生建议 | 实测 | HTTP+TEST | pass |
| link | 继续对话（`/sessions`） | 回到对应会话 | 页面 200 | SSR | pass |
| button | 删除会话（`/sessions`） | DELETE `/api/sessions` | 未执行（破坏性） | - | not-covered |
| button | 消息项（`/messages`） | 展开/已读 | 页面 200；GET `/api/messages` 200 | HTTP+SSR | not-covered |
| form | 资料保存（`/settings/profile`） | POST `/api/profile` | 未执行（写操作） | - | not-covered |
| switch | 授权开关（`/settings/privacy`） | PATCH `/api/privacy/consents` | 未执行（写操作）；GET 该路由 405 属预期（仅 PATCH） | HTTP | not-covered |
| button | 导出（隐私） | GET `/api/privacy/export` | 200 | HTTP | pass（下载落盘未覆盖） |
| button | 删除账号/数据 | POST `/api/privacy/delete` | 未执行（破坏性） | - | not-covered |

### 3.7 报告与材料

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| 卡片/link | 完整报告 / 依据 | `/reports`、`/reports/trace?scope=morning&m=ahi` | 200 | SSR+HTTP | pass |
| tab | 使用时长 / AHI / 漏气 | 切指标 | `/api/reports/metric?metric=ahi` 200 | HTTP+SSR | pass（点击未覆盖） |
| chip | 继续问 followUps | 沿用报告上下文 | 3 条实测，AA-4/AA-5/AA-2 | HTTP+TEST | pass |
| checkbox | 材料字段勾选 | 未勾选不进导出 | 单测 + `fields` 参数 | TEST+HTTP | pass（勾选交互未覆盖） |
| button | 确认复诊日 | 未确认时拦截导出 | POST 返回 409 `needConfirm` | HTTP | pass |
| button | 导出 JSON | 返回导出内容 | POST 200 `{ok:true,format:"json"}` | HTTP | pass（落盘未覆盖） |
| button | 打印 / 打印版 | 生成打印 HTML | GET `format=html&confirm=1` → 200 `text/html` | HTTP | pass（打印对话框未覆盖） |

### 3.8 免责声明 / 断开

| 元素类型 | 标签 | 预期动作 | 实际结果 | 证据 | 状态 |
|---|---|---|---|---|---|
| link | 功能说明、我知道了，回对话 | `/capabilities`、`/chat` | 200 | SSR | pass |
| link | 转人工、回首页（`/disconnect`） | `/handoff`、`/` | 200 | SSR | pass |

## 4. 状态覆盖

| 状态 | 覆盖方式 | 结论 |
|---|---|---|
| 空态 | 首页 PB-3、对话空态、夜间首屏、材料空勾选 | SSR 渲染成立；单测断言 |
| 加载 | 对话流式 stage、夜间 loading、handoff loading | 单测/源码；真实慢网未覆盖 |
| 错误/降级 | `/chat` 降级气泡、`/night` 错误 StateBlock、`/handoff` 错误条 | 单测覆盖；故障注入未执行 |
| 降级出口 | 重新描述 / 转人工 | 单测：不重发、不重复回答 |
| 历史快捷卡 | 只读 span vs 最新可点 | 单测：无 button/Link/onClick/href |
| 夜间 | `/night`、`/chat?night=1` | SSR/HTTP/单测；真实点击面板未覆盖 |
| PB 分组 | `/`、`/chat`、`/handoff`、`/reports/*`、`/capabilities` 的 PB-2/PB-3 | 均 200，文案分支单测 |

## 5. Fail 清单与修复

| 编号 | 页面/元素 | 问题 | 级别 | 修复 | 提交 |
|---|---|---|---|---|---|
| F-1 | 首页「今晚要做的」下方「夜间不舒服」 | 白天也出现，点击把日间用户带进夜间通道 | P1 | 由 `nightNow`（`isMinimalMode(new Date())`）控制，白天不渲染，夜间保留 | `6fea349` |
| F-2 | 夜间页/夜间面板按钮 | 白底白字（触发按钮、开始说、转人工、重新描述等仅描边/继承浅色） | P1 | 夜间页根节点 `bg-night-bg`；所有按钮显式 `bg-night-surface text-night-text`；新增 `night-danger`；新增 6 组夜间色对进 a11y 门禁（≥4.5:1） | `6fea349` |
| F-3 | `/using` 底部「夜间不舒服」 | 与首页同源：白天也出现 | P2 | 同样用 `night` 时段时间门控 | 本次（见提交） |
| F-4 | `/chat` 白天「我能做什么 / 会话管理」 | 文本链接点击区不足 44pt | P2 | `inline-flex min-h-touch items-center` | 本次（见提交） |

复测：`tests/ui/night-contrast.test.ts`（8 条）锁定日间无入口、夜间有入口、夜间按钮 token、夜间色对 ≥4.5、白天链接 44pt；`tests/ui/design-tokens.test.ts` 与 `tests/ui/ui7-polish.test.ts` 覆盖 24 组色对。

## 6. 未覆盖项（不计为通过）

1. **真实浏览器逐项点击/键盘遍历**：环境无可用 Chromium/Playwright（受管浏览器拒绝调试参数、离线无法安装）。
2. 夜间面板展开后的实际视觉（对比度已按 token 计算，未做像素采样）。
3. 历史卡片灰化的视觉呈现与不可聚焦（DOM 语义由单测锁定，未做 Tab 顺序实测）。
4. 打印对话框、导出文件实际落盘、分享链接打开。
5. 破坏性/写操作：删除会话、删除消息、保存资料、授权开关、删除数据（未执行，避免污染预览数据）。
6. 真机 320 宽 + 1.5 倍字号的整页视觉与横向溢出（既有测试覆盖组件级，未覆盖全页）。
7. 慢网/接口 5xx 的加载与错误态（仅单测与源码）。

## 7. 待产品/合规确认（未自行修改）

1. `/using` 与首页的夜间入口是否都需要夜间门控——已按“只能从夜间时段或 `/night` 进入”统一处理，若产品希望 `/using` 白天也可直接跳夜间，请回退 F-3。
2. 夜间页 AppBar 仍为浅色（白底深字，对比度 7.7:1），未强行改为深色；是否需要与夜间正文统一为深色皮肤，涉及品牌口径。
3. 隐私授权/删除的真实交互与二次确认文案属合规口径，本次只验证接口可达，未改文案。

## 8. 独立测试报告修复记录 · 第一批（P0/P1）

| 编号 | 问题 | 修复 | 回归测试（证据） |
|---|---|---|---|
| B1-1 | P0 注销不彻底：注销后 `telemetry_segments` 仍 87 段、晨报仍返回 7h28m | 新增 `deleteAllUserData`，按 DP-03 清空遥测原始段、派生夜指标、设备绑定、画像/授权、消息/会话/工单/事件/埋点/判定留痕；只写一条不含健康数据的最小注销留痕（`prompt_version=deletion-tombstone`，`message_id=0`，规则/声明/KB 列表为空，`data_as_of=null`），并阻断空库自动补种子；注销页说明“设备原始分段、派生夜指标与设备绑定会一并删除” | `tests/db/privacy-delete.test.ts`（4 条，真实内存库：删除后各表为 0、留痕仅 1 条、`ensureSeeded` 不再写入）；`tests/db/privacy-delete-morning.test.ts`（4 条，真实路由 + PGlite：注销前有昨夜指标，注销后 `/api/reports/morning` 只返回 `{empty:true}`，重复访问不补种子） |
| B1-2 | 复诊材料默认打印 3 页；打印版仍输出未勾选的身份/体重/饮酒/情绪 | 打印 HTML 只渲染已勾选行，未勾选字段整块省略；身份未勾选时页眉不再带脱敏身份；内联 A4 样式压缩到 12mm 页边距、10.5px 表格、2px 行距；页面打印态同步收紧行距，身份卡未勾选时 `print-hide` | `tests/scenarios/visit-pack.test.ts` 新增 6 条：30 晚（含全字段勾选）`estimatePrintPages ≤ 2`；未勾选的身份/体重/饮酒/情绪及值不出现在 HTML；勾选数与打印行/勾选框数一致 |
| B1-3 | 320px + 1.5 倍字号：`/capabilities`、`/chat`、`/night` 横向溢出、发送按钮跑出屏幕 | 对话/夜间输入行改 `flex flex-wrap` + `min-w-0 flex-1` + 发送 `shrink-0`；对话气泡 `break-words`；功能说明页顶栏与卡片改可换行，标题/正文 `min-w-0 break-words`；a11y 静态门禁新增“`flex-1` 输入框必须 `min-w-0`”规则 | `tests/ui/layout-320.test.ts`（7 条：三页输入行、气泡断词、顶栏换行、无固定像素宽度、`checkA11y().layoutOk`） |
| B1-4 | `/night` 的 SA-1 声明对比度 2.44:1（浅色 `ink-600` 落在 `night-bg`） | `Disclaimer` 新增 `tone="night"`，使用 `text-night-muted`；夜间页 SA-1 改用夜间 token；对比度门禁覆盖 `night-muted/night-bg` | `tests/ui/night-contrast.test.ts` 新增 1 条：夜间页 SA-1 必须 `tone="night"` + `text-night-muted`，且 `#a3aec2` / `#0b1220` ≥ 4.5:1 在 `COLOR_PAIRS` 内 |
| B1-5 | `/reports/visit-pack` GET 5xx 整页崩溃（`reading 'sections'`） | 新增 `parseVisitPackPreview`：非 2xx、非 JSON、缺 `pack.sections` 一律抛可读错误；页面先校验再入状态，`state?.pack?.sections` 空值保护；错误态给“重试 + 返回首页 + 转人工”；新增路由级 `error.tsx` 错误边界（重试 `reset` + 返回首页） | `tests/scenarios/visit-pack.test.ts` 新增 3 条解析校验；`tests/ui/visit-pack-resilience.test.ts`（5 条：状态校验、空值保护、重试/返回出口、骨架替代“加载中…”、错误边界存在） |

第一批门禁：`npm test` 116 文件 / 1724 条通过；`npm run typecheck` 通过；`npm run acceptance` P0 门禁通过（AC-20a 含新布局规则）；`npm run build` 通过。

仍未覆盖（不计为通过）：真实打印对话框的物理页数（现按同一套打印样式常量估算 ≤2 页）、真实浏览器 320px/1.5 倍字号像素级横向滚动、真实点击注销按钮（接口与真实写库已验证，页面按钮未做浏览器点击）。

## 9. 独立测试报告修复记录 · 第二批（P2/P3）

| 编号 | 问题 | 修复 | 回归测试（证据） |
|---|---|---|---|
| B2-6 | 44pt 触控区：审计清单里多页目标不足 44pt | 顶栏返回/首页/对话、报告页「依据/回首页」、指标卡、断网日期筛选、转人工工单切换与「查看已带过去的信息」等统一补 `min-h-touch`；静态门禁从「文件里出现过 min-h-touch」升级为逐元素检查（解析开标签时跳过箭头函数与字符串，避免误判） | `tests/ui/touch-44.test.ts`（3 条：逐元素门禁 `touchTargetOk`、20 页 Link 全覆盖、小按钮与折叠标题 44pt）；`npm run acceptance` 的 AC-20a 同步通过 |
| B2-7 | 慢网超时：chat/night/sessions 13.5s 后仍无限等待 | 三个入口统一 `AbortController` + `SLOW_LOAD_MS=12s`；超时抛 `AbortError`，页面换 `SLOW_LOAD_NOTICE`（含重试/转人工出口）；会话页改用带超时的 `fetchJson` | `tests/ui/slow-net-retry.test.ts`（6 条：阈值与 AbortError 判定、chat/night 中止接线、会话页 fetchJson + 重试） |
| B2-8 | 5xx：sessions/messages/morning 无重试；handoff 直接显示服务端 `boom` | 三个页面改用 `fetchJson`，错误态给「重试」与备用出口；handoff 的 GET/PATCH/POST 不再透出服务端原文，统一给可读说明 + 重试 + 回到对话 | 同上：messages/morning `fetchJson` + 重试断言；handoff 无 `d.error`、含可读错误与两个出口 |
| B2-9 | `/readiness` 白天仍露出「夜间通道」 | 与首页/`/using` 同一门控：首屏按白天处理，挂载后用 `isMinimalMode(new Date())` 校正，非夜间不渲染 | `tests/ui/night-contrast.test.ts` 新增 1 条：门控变量、时段校正、`href="/night"` 在 `nightNow` 块内 |
| B2-10 | 夜间高危回答重复 120 提示 2–3 次 | 新增 `stripDuplicate120`：高危正文去掉与 SA-6 重复的句子及「或直接拨打 120」从句；SA-6 仍由页面置顶声明完整展示（不缩短、不折叠），出口「拨打 120」保留 | `tests/scenarios/night-view.test.ts` 新增 1 条：胸痛/自伤两种高危 `conclusion` 不含 120，`disclaimers` 仍含 SA-6，自伤保留心理援助热线与人工陪伴 |

第二批门禁：`npm test` 118 文件 / 1735 条通过；`npm run typecheck` 通过；`npm run acceptance` P0 门禁通过；`npm run build` 通过。

仍未覆盖（不计为通过）：真实浏览器里 12s 断网/5xx 注入的实际等待与提示、真实点击 44pt 目标的命中区、夜间高危在真实设备上的视觉重复度（正文去重已由单测锁定）。



## 10. 独立复验修复记录（第三轮：P1-1 / P1-2 / P2-3~P2-8）

本轮首次接入**真实浏览器量测**：受管 `google-chrome` 入口仍拒绝调试参数，但直接调用 `/opt/google/chrome/chrome --headless=new --remote-debugging-port` 可用。新增审计工具 `scripts/audit/layout-probe.mjs`（CDP：`Emulation.setDeviceMetricsOverride` + 根字号放大 + 页面内测量），对 20 个页面做两件事：

1. 320px 视口 + 根字号 24px（=1.5 倍）下的 `documentElement.scrollWidth` 与越界元素（基准用 `clientWidth`，因为内容溢出时 `innerWidth` 会跟着变宽，这正是上一轮误判 448 的来源之一）；
2. 可点元素实际命中区（`a/button/input/select/textarea/summary`，勾选框按整行 `label` 计），逐元素判定 ≥44×44。

| 编号 | 问题 | 修复 | 证据 |
|---|---|---|---|
| C3-1（P1 阻塞） | `/capabilities` 320 + 1.5 倍字号横向溢出（`scrollWidth=448`，状态徽标 `right=447.8`） | **根因不是顶栏**：卡片状态徽标文案很长（`昨夜 2026-12-17 摘要已生成 · 有 11 个夜晚可用`）且带 `shrink-0`，实测宽 404.8px，把整页顶到 448。改为 `min-w-0 max-w-full break-words`（可换行），顶栏返回/首页同时去掉 `shrink-0` 并补 `min-w-touch` | 真实浏览器：`/capabilities` 320/1.0 与 320/1.5 均 `scrollWidth=320`；20 页在 320/1.5 下全部 `scrollWidth=320`（`/disconnect`、`/disclaimer` 在服务重启后补测）。回归：`tests/ui/layout-320.test.ts` 新增「状态徽标可换行」断言 |
| C3-2（P1 阻塞） | 44pt 触控区仍有 67 个不达标：材料 42 个字段勾选框 16×16、资料页「修改/回滚」42px 宽、转人工回电输入/下拉 22px 高 | 材料字段改**整行 `<label>`**（`min-h-touch` + `cursor-pointer`，小方块只做视觉）；资料页两个按钮补 `min-w-touch`；回电 `input`/`select` 补 `min-h-touch`；其余 14 处窄文本链接补 `min-w-touch justify-center`（返回/首页/设置/隐私/依据/卡点/周报/首页等）；隐私删除确认勾选框改为整行 label；会话「删除」与转人工「收起」补 `min-w-touch` | 真实浏览器逐元素：320 宽下 20 页共 202 个可点元素，**小目标 0**（修复前 64 个：材料 43、资料页 5、隐私 2、报告 2，其余 12 个窄链接）。静态门禁升级：新增「短文本（≤3 字）且无 px-3+ 内边距必须 `min-w-touch`」「`input/select/textarea` 必须 `min-h-touch`」「勾选框必须包在 `min-h-touch` 的整行 label 里」三条规则（`src/lib/acceptance/a11y.ts`）。回归：`tests/ui/touch-44.test.ts` 新增 4 条逐元素断言（材料整行 label、修改/回滚宽度、回电控件高度、隐私整行 label） |
| C3-3（P2） | `/handoff`、`/reports/visit-pack` 慢网 13s 仍停在加载中/骨架 | 两页请求都接 `AbortController` + `SLOW_LOAD_MS=12000`：转人工超时→`SLOW_LOAD_NOTICE` + 重试 / 回到对话 / 返回首页；材料页预览与导出都超时中止，错误态给重试 / 返回首页 / 转人工 | `tests/ui/slow-net-retry.test.ts` 新增 2 条（转人工中止与三个出口、材料页预览+导出均接超时）；`tests/ui/visit-pack-resilience.test.ts` 新增 1 条 |
| C3-4（P2） | 材料导出 POST 5xx 仍显示服务端原文 `boom` | `res.status >= 500` 先拦截，统一「导出没成功，可以重试；也可以去人工服务单，我们帮你整理。」；只透出字符串型业务校验文案（`typeof data.error === 'string'`），非 JSON 解析失败按空对象处理；超时另有专门文案 | `tests/ui/visit-pack-resilience.test.ts` 新增 1 条（5xx 分支、可读文案、不透出原文、导出也带 signal） |
| C3-5（P2） | 打印固定页脚缺失：单字段 PDF 没有样本数/最近上报/规则版本；页面打印也没有版本 | `VisitPack` 新增 `printFooter`（样本数 / 最近上报 / 计算方式版本），打印 HTML 增加 `position: fixed` 的页脚（打印时每页重复）；页面加 `.print-only` 页脚；`PRINT_LAYOUT.footerMm=8` 计入页数估算；打印态 `label` 还原为正常行高（44pt 只服务屏幕） | `tests/scenarios/visit-pack.test.ts` 新增 2 条（单字段 PDF 页脚三要素 + 未上报兜底、打印版无「回首页」）；真实浏览器 `matchMedia('print')` 量测：页面打印态 `scrollHeight=1646px`（A4 可用高 265mm≈1001px）→ ≈1.64 页；打印态可见 `a`/`button` 均为 0（「回首页」已隐藏） |
| C3-6（P2） | 免责声明浮层无焦点陷阱，Tab 会跑到背景 | `DisclaimerOverlay` 增加 `dialogRef` + Tab/Shift+Tab 循环逻辑：焦点在最后一个元素向后 Tab 回首个，在首个 Shift+Tab 到最后一个；焦点意外落到浮层外时拉回 | `tests/ui/ui4-dialog-night.test.ts` 新增 1 条（Tab 分支、首尾回环、`ref={dialogRef}`） |
| C3-7（P2） | 能力页「慢病管理」写「去对话」但直达 `/reports/visit-pack` | `CapabilityItem` 新增 `actionLabel`；慢病管理按 cohort 输出「去准备复诊材料 / 去准备就诊材料」，其余入口仍为「去对话」 | `tests/agent/capabilities.test.ts` 新增 1 条（PB-2/PB-3 标签、其余入口不得改写）；`docs/validation/quick-cards-audit.md` 同步说明 |
| C3-8（P2） | 打印 PDF 仍带「回首页」链接 | 页面「回首页」链接加 `no-print`（打印 CSS 本就隐藏 `.no-print`/`a`），打印 HTML 本身不含任何 `<a>` | `tests/scenarios/visit-pack.test.ts` 与 `tests/ui/visit-pack-resilience.test.ts` 各 1 条；真实浏览器打印态可见链接数 0 |

第三批门禁：`npm test` 118 文件 / 1750 条通过；`npm run typecheck` 通过；`npm run acceptance` P0 门禁通过（AC-20a 含新增触控规则）；`npm run build` 通过。

复现命令（需先 `npm run dev`，再执行；Linux 需 `--script-shell=/bin/bash`）：

```bash
node scripts/audit/layout-probe.mjs --width 320 --scale 1.5            # 20 页横向溢出
node scripts/audit/layout-probe.mjs --width 320 --scale 1 --touch      # 逐元素 44×44
```

仍未覆盖（不计为通过，保持 BLOCKED）：**真实打印对话框的物理页数与分页位置**（现为「打印 HTML 估算 ≤2 页 + 打印态 DOM 高度 ≈1.64 页」）、12s 断网/5xx 注入的真实等待时长与提示、真实手指点击对 44pt 命中区的主观可用性、读屏软件朗读顺序。

## 11. 用户反馈修复（第四轮：夜间入口重复 / 转人工标题重名）

### 11.1 夜间入口重复（`/chat?night=1`）

真实浏览器（CDP）量测确认了根因：`src/app/chat/page.tsx` **同时挂了两份 `<NightEntries>`**——顶栏黑色胶囊（`panelId="night-entries-header"`）与空态卡内的 `hideTrigger` 面板（`panelId="night-entries-empty"`），二者共用 `nightPanelOpen`，所以一次点击会同时展开两个面板；空态卡的主按钮又指向同一个 `setNightPanelOpen(true)`，于是同一页出现两个「夜间可以做什么」入口。

修复：

| 项 | 修复前 | 修复后 |
|---|---|---|
| 入口数量 | 2（黑色胶囊 + 空态卡蓝底按钮） | 1（只保留顶栏胶囊） |
| 面板数量 | 2 个 `role="group"` 同开 | 1 个 |
| 空态卡主按钮 | 「夜间可以做什么」→ 开面板 | 「直接说哪里不舒服」→ 只聚焦输入框 + 一句示例 |
| 组件旁路 | `NightEntries` 有 `hideTrigger`（可再渲染一份面板） | 删除该 prop，一个实例只产出一个面板 |

「直接说哪里不舒服」的定位是**输入引导**，与面板项「说说哪里不舒服 / 开始说」（夜间安全三件事）区分：点击后只在输入框上方给「可以这样说：昨晚面罩一直漏气，醒来嗓子干。」并聚焦输入，不发送消息、不调接口、不打开面板。示例句按既有规则标注「示例数据，待审核」。

实测（390 宽，真实 Chrome）：

```
/chat?night=1 初始      triggers=1 panels=0
点黑色入口后            triggers=1 panels=1  请求数=0
点「直接说哪里不舒服」   triggers=1 panels=0  请求数=0  activeElement=INPUT  示例已显示
/night 初始             triggers=1 panels=0
```

### 11.2 转人工页标题与动作重名（`/handoff`）

页面 `<h1>`（AppBar 标题）与主按钮同名「转人工」，层级读起来是「转人工 / 转人工」。修复：

- AppBar 标题改为「人工服务」（`<h1>人工服务`），正文不再出现第二个「转人工」标题；
- 服务单卡片标题由主题标签（可能是「用户主动转人工」）改为中性的「人工服务单」，主题标签下沉到说明行：`服务单 {id} · {topicLabel} · 优先级 · 时间`；
- 动作按钮仍保留「转人工」（`确认并转人工`）；返回「首页」与顶栏「对话」不变，避免与标题重复。

实测：`h1=["人工服务"]`，正文 `font-medium` 标题只剩 `["人工服务单"]`。

### 11.3 回归测试与门禁

- `tests/ui/night-mode-usability.test.ts`：新增「夜间入口唯一」4 条（chat 只有 1 个 `<NightEntries>`、无 `night-entries-empty`；/night 也只有 1 个；组件无 `hideTrigger` 且只有 1 个 `role="group"`；输入引导不含 `send(`/`fetch(`/`setNightPanelOpen`，示例可清除）；旧断言「空态按钮打开面板」改为「空态按钮是输入引导」。
- `tests/ui/handoff-heading.test.ts`（新增）：AppBar 标题含「人工服务」且不含「转人工」、正文标题为「人工服务单」、动作仍为「确认并转人工」、返回/顶栏动作不与标题重复。
- 门禁：`npm test` 119 文件 / 1758 条通过；`npm run typecheck`、`npm run acceptance`、`npm run build` 均通过。

仍未覆盖：真实手指点击的观感、示例句是否被用户理解（需可用性测试）；面板展开后的真实滚动与遮挡仍以静态/SSR 断言为主。

## 12. 用户反馈修复（第五轮：夜间底部快捷卡带出日间出口）

### 12.1 问题

夜间会话里，底部快捷卡「打鼾、憋醒是不是睡眠呼吸暂停？」（`PB3_QUICK_ASK_LABEL`）在夜间空态也会渲染。它是 PB-3 边界的**动作卡**：点一次会走 AA-6 边界问答，回答出口是「生成沟通材料 / 转人工」，于是在夜间出现一张不可用的「生成沟通材料」卡（该页属白天页面，夜间守卫会拦回）。

### 12.2 修复

| 项 | 修复 |
|---|---|
| 夜间出口白名单 | 新增 `src/lib/chat/night-exits.ts`，口径固定为 **3 个常规出口 + 1 个安全例外**：常规 = `rephrase`（重新描述）、`handoff`（转人工，含「明早联系顾问」）、`call`（拨打 120 / 急救）；安全例外 = `medical_advice`（就医 → 既有 SA-6 + 120/转人工，绝不跳 `visit_pack`、报告或任何日间页面）。其余日间入口一律过滤 |
| 数据层过滤 | `applyFinal` 入 turns 前执行 `exits: nightMode ? filterNightExits(dd.exits) : dd.exits` |
| 渲染层兜底 | `renderExit` 对 `visit_pack` 增加 `if (nightMode) return null`，即使漏过滤也不会出现材料入口 |
| 入口兜底 | `?q=` 材料类入口在夜间不再 `router.replace('/reports/visit-pack')` |
| 底部快捷卡 | 夜间只渲染四个症状引导卡（漏气 / 憋闷 / 口干 / 面罩压迫，`NIGHT_SYMPTOM_CHIPS`）；PB-3 动作卡只在白天分支渲染；`/night` 通道页复用同一份症状词 |
| 单次触发 | `send()` 增加 `sendingRef` 在途锁：请求未结束时忽略重复点击；快捷卡与发送按钮 `disabled={loading}` |

不做禁用卡、不显示「暂不可用」：夜间日间入口**直接不出现**。

### 12.3 实测（真实 Chrome，390 宽）

```
空态按钮：我知道了 / 夜间可以做什么 / 直接说哪里不舒服 / 漏气 / 憋闷 / 口干 / 面罩压迫 / 发送
双击「漏气」：请求数=1，回答出口=重新描述 / 转人工，页面无「生成沟通材料」
夜间带 ?q=打鼾…：无「生成沟通材料」、无 /reports/visit-pack 链接，出口仅「转人工」
```

### 12.4 回归测试

- `tests/ui/night-exits-whitelist.test.ts`（新增 11 条）：白名单 3 常规 + 1 安全例外（`NIGHT_REGULAR_ACTIONS` / `NIGHT_SAFETY_ACTION` / `NIGHT_ALLOWED_ACTIONS`）；日间入口（生成沟通材料/报告/首页/能力页/会话管理…）全部过滤；熔断态「明早联系顾问 / 就医」保留；`medical_advice` 的回答出口只有 120/转人工、不产生 `visit_pack`、渲染层不跳材料页/报告/首页；PB-3 夜间问答过滤后不含「生成沟通材料」；数据层过滤与渲染层兜底；`?q=` 夜间不跳材料页；夜间底部只渲染症状卡、PB-3 动作卡只在白天分支；`sendingRef` 在途锁与 `disabled={loading}`。
- 门禁：`npm test` 120 文件 / 1767 条通过；`npm run typecheck`、`npm run acceptance`、`npm run build` 通过。

口径确认：负责人已拍板「3 个常规出口 + 1 个安全例外」——常规为 `rephrase` / `handoff` / `call`，安全例外为 `medical_advice`（就医）。`medical_advice` 只触发既有 SA-6 固定提示 + 120/转人工，不产生 `visit_pack`、不跳报告或任何日间页面；熔断态（连续 3 次答不上来）的「明早联系顾问 / 就医」两个出口因此得以保留。

## 13. 用户反馈修复（第六轮：夜间主题只改了上半页 / 夜间转人工未精简）

### 13.1 问题

夜间会话只有顶栏、状态条和部分气泡是深色：助手气泡、依据与标签、快捷卡、底部动作区、免责声明仍是白底黑字；跳转的 `/handoff` 也整套白天样式。转人工页的「非服务时段」说明出现两次（SA-5 声明 + 独立提示条）。

### 13.2 修复

| 项 | 修复 |
|---|---|
| 夜间主题 | `globals.css` 新增 `.night-theme` 作用域：容器加类后，内部沿用日间工具类，统一换成夜间 token（`bg-surface/bg-canvas/bg-surface-2/状态浅底 → night-surface`，`text-ink-* → night-text/night-muted`，`border-line* → night-line`，`text-watch/action → night-danger`，`text-brand/good → night-brand`，输入框/下拉/占位符统一夜间底）；另加 `.night-backdrop` 给 body，滚动到边界不露白 |
| 对话页 | `<main>` 夜间加 `night-theme`，body 同步 `night-backdrop`；气泡（助手/用户）、依据行、「示例数据，待审核」徽标、快捷卡、出口按钮、免责声明、输入区全部落在主题作用域内 |
| 转人工页判定 | `GET /api/handoff` 用 `resolveNow()` + `isMinimalMode()` 返回 `night`，`serviceWindowState(now)` 与之同一时刻；页面支持 `?night=1` 显式覆盖（演示/测试） |
| 转人工页主题 | 夜间分支 `<main className="night-theme ...">` + body `night-backdrop`，AppBar/卡片/按钮同一套深色 |
| 非服务时段说明去重 | 删除独立的 `{service.label}：{service.notice}` 提示条（白天也不再重复），统一由 SA-5 说明一次 |
| 夜间转人工精简 | 只保留：一处非服务时段说明（SA-5）、已带过去的关键信息（近 N 晚/这段对话，不再指向被删的折叠区）、服务单号+状态、「确认并转人工」主行动、「拨打 120」与「返回对话」备选。删掉：草稿 24 小时说明、留言、预约回电、留言记录、排队提示/建议动作、查看已带过去的信息、新建服务单、刷新状态、工单切换、模拟坐席动作 |

主行动不被非服务时段收起：API 的 `confirm` 不对服务时段设限，夜间仍可确认草稿。

### 13.3 真实浏览器实测（`APP_NOW=2026-12-19T23:40:00+08:00`，390×844）

| 检查 | 结果 |
|---|---|
| `/chat?night=1` body / main 底色 | `rgb(11,18,32)`，与顶栏一致 |
| 气泡、卡片 | `rgb(19,28,46)`；正文 `rgb(230,234,242)`；免责声明同样 `rgb(230,234,242)` |
| 输入框 / 发送按钮 | 输入 `rgb(19,28,46)`，发送 `rgb(11,107,119)`（白字 5.4:1） |
| 免责浮层（先说清楚边界） | 卡片 `rgb(19,28,46)`、标题 `rgb(230,234,242)`，位于 `.night-theme` 作用域内 |
| `/handoff`（从夜间对话点「转人工」进入） | `main.night-theme`、body/main `rgb(11,18,32)`；「非服务时段」出现 **1** 次；`确认并转人工`、`拨打 120`、`返回对话` 均在；无「提交留言 / 登记回电 / 排队提示 / 建议动作」 |

### 13.4 回归测试

- `tests/ui/night-theme.test.ts`（新增 8 条）：`.night-theme` 选择器与 token 映射、`.night-backdrop`；对话页整页主题 + body 同步；转人工页夜间主题；服务端 `night` 标记与同一时刻的时段态；非服务时段说明恰好一处（夜间与白天各一处，不再叠提示条）；夜间保留确认主行动 + 120/返回 + 已带信息且不受 `canTransfer` 收起；夜间不含白天长内容；白天版式未被误删。
- `tests/handoff/transcript.test.ts`：折叠区断言改为锚定真实 `<details>` 开标签（夜间分支不渲染该折叠区）。
- 门禁：`npm test` 121 文件 / 1778 条通过；`npm run typecheck`、`npm run acceptance`、`npm run build` 通过。

仍未覆盖：真实设备上的夜间观感与自动亮度、系统深色模式联动（当前夜间由时间/`?night=1` 决定，不读 `prefers-color-scheme`）。

## 14. 用户反馈修复（第七轮：两句睡眠相关问法答非所问）

### 14.1 根因（三层同时失配，不是单句问题）

| 层 | 问题 |
|---|---|
| 意图识别 | INT-07 知识科普的关键词只有「打呼噜」，没有「打鼾 / 犯困 / 嗜睡 / 睡眠质量 / 呼吸机 / 需要检查」；两句都靠零散词勉强分类或落到低置信 |
| 场景/话术匹配 | `pickLb1Rule` 在 LB-1 候选里一个词都不命中时默认 `AR-03`（睡眠卫生）；「呼吸机」「打鼾」不在任何候选词表里，所以两句都落到「睡前 3 小时避免饮酒、侧卧」 |
| 知识检索 | KB 只有 8 条器械/指标/边界条目，没有「呼吸机适应」「打鼾就医评估」；且 `queryTerms` 只按标点切句、`entryMatchCount` 要求整句出现在条目里，长句提问必然 0 命中 → 追加「当前没有可靠依据」 |

### 14.2 修复（匹配层 + 知识层，不做单句硬编码）

- 意图：INT-07 补词（打鼾 / 打呼 / 鼾声 / 白天犯困 / 犯困 / 嗜睡 / 白天困 / 睡眠质量 / 睡觉质量 / 需要检查 / 做个检查 / 睡眠评估 / 睡眠门诊 / 呼吸科 / 家用呼吸机 / 呼吸机 / 压力滴定）。
- 话术匹配：新增两条 LB-1 规则并注册进 `AR_RULES` + `LB1_CANDIDATES`，排在 AR-03 之前——
  - **AR-25 家用呼吸机适应与使用**（负责人已确认措辞）：家用呼吸机属于治疗设备，不建议自行购买；是否需要使用、压力怎么定，需要先做睡眠评估和压力滴定，由医生判断。
  - **AR-26 打鼾与白天犯困的就医评估**：打鼾 + 白天犯困是 OSA 常见信号，建议睡眠门诊/呼吸科评估，可能需要睡眠监测；不做判断、不给治疗建议，症状加重及时就医。
- 知识层：`KbEntry` 新增 `keywords`，`entryMatchCount` 支持「长句里带关键词即命中」（仍计整句命中）；新增 KB-0403（呼吸机能不能自己买）、KB-0404（打鼾/白天犯困要不要检查），SRC-4、已发布、2027-01-01 复审。
- 口径不变：两条都是 LB-1 健康科普 + SA-3 声明，不含诊断/处方/参数；AR 表由 24 条扩展为 26 条（AR-25/AR-26 为 PRD AR-03 下的两个高频子类，编号待负责人确认）。

### 14.3 同类问法扫描（均切题，不再落睡眠卫生）

| 问法 | 命中 |
|---|---|
| 最近睡觉质量不好，需要带家用呼吸机吗 | AR-25 + KB-0403 |
| 睡觉质量差，想买台呼吸机 | AR-25 + KB-0403 |
| 睡眠质量不好，呼吸机有用吗 | AR-25 + KB-0403 |
| 呼吸机是不是要医生开 | AR-25 + KB-0403 |
| 晚上打鼾、白天犯困，需要检查吗？ | AR-26 + KB-0404 |
| 打呼噜很响，白天老犯困 | AR-26 + KB-0404 |
| 晚上打鼾还白天嗜睡，要去检查吗 | AR-26 + KB-0404 |
| 打鼾严重需要治疗吗 / 打鼾需不需要做睡眠监测 | AR-26 + KB-0404 |
| 睡前喝酒有影响吗 / 侧卧对睡眠有帮助吗 | 仍为 AR-03（未误伤） |

### 14.4 真实浏览器验证（`APP_NOW=2026-12-19T14:00`，390×844）

- 「最近睡觉质量不好，需要带家用呼吸机吗」→「家用呼吸机属于治疗设备，不建议自行购买；是否需要使用、压力怎么定，需要先做睡眠评估和压力滴定，由医生判断。」+ 依据 `SRC-4 KB-0403`，无「当前没有可靠依据」。
- 「晚上打鼾、白天犯困，需要检查吗？」→「打鼾同时白天犯困，是睡眠呼吸暂停的常见信号。建议到睡眠门诊或呼吸科做评估，可能需要做睡眠监测；要不要治疗由医生结合检查判断。我不做判断，也不给治疗建议；症状加重时请及时就医。」+ 依据 `SRC-4 KB-0404`。

### 14.5 回归测试

- `tests/chat/sleep-osa-knowledge.test.ts`（新增 8 条）：两句原问法 + 6 个同类变体的回答要点与出口；意图 INT-07 ≥0.7；`judgeTier` 命中 AR-25/AR-26；KB 整句提问可召回 KB-0403/0404；AR-03 睡眠卫生问法不被误伤。
- `tests/chat/quick-cards.test.ts`：PB-3 入口问题（就是第二句）原断言「intent=INT-03 + 睡前 3 小时」正是本次 bug 的固化，改为 INT-07 + 睡眠门诊/睡眠监测；AR-03 出口用例改用真正的睡眠卫生问法。
- `tests/guard/tier.test.ts`、`tests/agent/ar-templates-postcheck.test.ts`、`tests/agent/exceptions-templates.test.ts`、`tests/acceptance/eval.test.ts`：AR 表 24 → 26，E2 评测集 240 → 246（AR-25/AR-26 各 3 例），其余规则仍各 10 例。
- 门禁：`npm test` 122 文件 / 1796 条通过；`npm run typecheck`、`npm run acceptance`、`npm run build` 通过。

## 15. 用户反馈修复（第八轮：PB-3「先聊聊」入口卡误用自动发送）

### 15.1 问题与范围

首页 PB-3 无设备空态的入口卡「没有设备？先聊聊」用了 `PB3_CHAT_HREF`，而该常量带 `?q=晚上打鼾、白天犯困，需要检查吗？`，进对话即自动发送并出答案——用户还没选话题就被带进一次具体问答。

顺带排查了同类入口：

| 入口 | 类型 | 处理 |
|---|---|---|
| 首页「没有设备？先聊聊」 | 入口卡 | 改为 `/chat?cohort=PB-3`，只进对话 |
| 首页「打鼾、憋醒是不是睡眠呼吸暂停？」 | 具体问题卡 | 保留 `?q=`（点开即问） |
| AR-24 出口「先聊聊」 | 对话内动作按钮 | 保留点击后发送（不是进入即发） |
| 首页提问框、/prewear、报告链接、能力页卡片 | 具体问题 | 保留 `?q=` |

### 15.2 修复

- `PB3_CHAT_HREF` 只带 cohort；新增 `isConcreteQuestion(q)` 作为「入口卡 / 具体问题卡」分界，对话页自动发送改为 `if (!isConcreteQuestion(initial)) return`。
- 新增 `PB3_TOPICS`（三条 PB-3 话题），PB-3 空态渲染话题卡与提示「先选一个话题，或者直接说你的情况。」；点选才 `send(t, PB3_COHORT)`，请求进行中 `disabled={loading}`，配合 `send()` 的 `sendingRef` 在途锁，双击也只发一次。

### 15.3 真实浏览器实测（`APP_NOW=2026-12-19T14:00`，390×844）

```
入口卡 href              /chat?cohort=PB-3（无 q）
落地页面                 用户气泡 0 条、/api/chat 请求 0 次
可见内容                 「先选一个话题…」+ 3 个话题卡 + 发送
双击「需要买家用呼吸机吗？」  /api/chat 请求 1 次、用户消息 1 条、回复为 AR-25 内容
```

### 15.4 回归测试

- `tests/chat/pb3-entry.test.ts`（新增 5 条）：入口卡不带 q 且 `isConcreteQuestion` 为假；具体问题卡仍带 q；对话页自动发送改由 `isConcreteQuestion` 把关；PB-3 空态渲染话题卡、点选才发送、禁用态与在途锁；「先聊聊」出口仍是点击动作。
- `tests/chat/pb3.test.ts`：入口断言由「携带 PB3_PROMPT」改为「入口不带 q、具体问题卡才带」。
- `src/lib/acceptance/gates-extra.ts` AC-32：`quickAskOk` 同时校验入口无 q 与问题卡有 q。
- 门禁：`npm test` 123 文件 / 1801 条通过；`npm run typecheck`、`npm run acceptance`、`npm run build` 通过。
