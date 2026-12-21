# M2-2 FE-06 报告内追问下钻交互验收追溯

> 分支：`fix/m2-2-seed-race`（从 `feat/m2-2-fe-06` 的 `0f44c1c` 切；main 保持 `f309293`，不合 main、不打 tag）
> 依据：`docs/m2/m2-task-breakdown.md#L41`（FE-06）、`docs/m2/m2-scope.md#L49`（S4）、
> `docs/m2/m2-architecture-review.md`（D-02）、`docs/m2/be-06-followup-drilldown.md` §2 契约 / §3 路由 / §6.1 回放、
> `docs/m2/fe-05-ac-trace.md`（报告侧落点与降级范式）
> 性质：展示与交互层交付，只消费 BE-06 既有接口；不改接口、不改口径、不改 `guard/**` 判定与阈值。
> E-1 / E-2 / E-3 状态不变，不代表 M2 通过，也不安排灰度。

## 1. 范围与落点

| 类别 | 内容 |
|---|---|
| 交付 | 周报页报告侧「报告内追问」入口与回显：提问、回答（首段 ≤120 字 + 展开）、回到原指标、越界/高危出口、连续未解决候选动作卡（单屏 ≤2 张）、同轮重复请求提示、错误态可恢复 |
| 代码落点 | 卡片 `src/components/FollowupCard.tsx`；容器 `src/components/ReportFollowup.tsx`；共用判定 `src/lib/reports/followup-ui.ts`；落位 `src/components/ReportsBody.tsx`（对比基线卡之后、页脚之前）与 `src/app/reports/page.tsx` |
| 取数 | 只调 `POST /api/reports/followup`（BE-06）。请求体只放接口接受的字段：`followupId`、`question`、`sessionId`、`anchorReport`，以及由 `anchor.metric` / `anchor.nightDate` 解析出的锚点 |
| `anchor.path` 的用法 | `anchor.path` 是接口返回的「回到原指标」链接（`/reports/metric?m=…` 等）；BE-06 契约没有 `anchor.path` 入参，因此请求侧用 `anchor.metric` + `anchor.nightDate`，指标缺失时回退解析 `anchor.path` 的 `m=` |
| 候选卡契约 | 一律使用接口返回的 `{ label, action, path }`：`action` 原样回填，不自造动作；`path` 只作为前端未实现该 action 时的兜底跳转 |
| 不做 | 月报本体与 30 天入口（FR-RPT-03）、人群分位进入周报位、真实推送 / 调度、跨用户比较、诊断与因果判定、BE-06 接口与埋点改动 |

## 2. 逐条 AC 映射

| # | 验收点 | 判定口径（代码事实） | 代码证据 | 测试 / 证据 | 对应 AC / 需求 |
|---|---|---|---|---|---|
| 1 | 报告内有追问入口，可就地提问 | 周报页在对比基线之后、页脚之前注入 `<ReportFollowup anchorReport="weekly" />`；入口为 `aria-label="报告内追问"` 的区块 + 输入框 + 提交按钮 | `src/app/reports/page.tsx#L76`；`src/components/ReportsBody.tsx#L28`、`#L67`；`src/components/FollowupCard.tsx#L90`、`#L110` | `tests/ui/report-followup-fe06.test.ts#L112`、`#L381`；`docs/m2/fe-06/01-entry-390.png`（真实接口） | FR-RPT-08 主体、S4 |
| 2 | 回答引用当前报告数据与口径 | 回答文本原样来自接口（14 晚窗口、当前值、基线、KB 口径），前端不重算、不改写 | `src/components/FollowupCard.tsx#L140`；`src/lib/reports/followup-ui.ts#L235` | `tests/ui/report-followup-fe06.test.ts#L123`；`02-answer-390.png`、`03-answer-320.png`（真实接口） | FR-RPT-08、AC-19（回归） |
| 3 | 追问可回到原指标 | 渲染接口 `anchor.path` 为「回到原指标」链接；越界 / 高危的锚点指向对话或转人工，不冒充原指标 | `src/lib/reports/followup-ui.ts#L289`；`src/components/FollowupCard.tsx#L172` | `tests/ui/report-followup-fe06.test.ts#L123`；`tests/db/report-followup-fe06-wiring.test.ts#L75`；`02-answer-390.png` | FR-RPT-08「可跳转到对应图表位置」 |
| 4 | 回答首段 ≤120 字 | `ANSWER_LEAD_MAX=120`；正文首段按标点截断（超长补省略号，长度仍 ≤120），其余折叠；安全短路不截断 | `src/lib/reports/followup-ui.ts#L20`、`#L198`、`#L235` | `tests/ui/report-followup-fe06.test.ts#L70`、`#L80`、`#L100`；`evidence.json` 真实接口场景的 `leadLength` 只有 96 / 113 / 53 三种（02/03/04/07=96，13=113，05/06/11/12=53） | FE-06 任务表验收列 |
| 5 | 单屏候选卡 ≤2 张 | `CANDIDATES_PER_SCREEN=2`，接口给 3 张时首屏 2 张 + 「换一批建议」/「上一批建议」前后翻页；页码越界自动收敛，任意一页都 ≤2，候选总数不变 | `src/lib/reports/followup-ui.ts#L23`、`#L259`；`src/components/FollowupCard.tsx#L192`、`#L209` | `tests/ui/report-followup-fe06.test.ts#L167`、`#L184`；`05-candidates-390.png`、`11-candidates-320-font150.png`（真实接口，截图为 2 张） | FE-06 任务表验收列、AC-20a |
| 6 | 候选动作原样回填，不自造 action | 点击候选卡只发 `{ sessionId, followupId, action }`，`action` 取自接口；落点链接的 `href` 取 `candidate.path` | `src/lib/reports/followup-ui.ts#L185`、`#L278`；`src/components/ReportFollowup.tsx#L170` | `tests/ui/report-followup-fe06.test.ts#L193`、`#L216`；`tests/db/report-followup-fe06-wiring.test.ts#L134`；`06-action-backfill-390.png`、`12-action-backfill-320.png`（真实接口，`action=handoff` / `view_trend`） | BE-06 §3 接线契约、AC-19 |
| 7 | 同轮重试 / 刷新不推进轮数，重复请求按 `duplicate=true` | `followupId` 由「会话 + 报告位 + 规范化问题」确定性派生（客户端显式传 `followupId`），同句重试 / 刷新后重问得到同一键 → 服务端判重放；会话标识存 `sessionStorage`，刷新不换会话 | `src/lib/reports/followup-ui.ts#L112`、`#L128`；`src/components/ReportFollowup.tsx#L141`；`src/components/FollowupCard.tsx#L160` | `tests/ui/report-followup-fe06.test.ts#L144`、`#L348`、`#L360`；`tests/db/report-followup-fe06-wiring.test.ts#L109`；`07-duplicate-390.png`（真实接口两次 200，第二条提示重复） | FR-RPT-08 异常分支、BE-06 P1-1 |
| 8 | 错误态（400/403/404/500、网络失败）有可恢复出口 | 按状态码分流出标题 + 说明 + 出口：400 在存在本次失败请求时给「重新提交」（空白提交没有请求，按钮不显示）、403 不给重试改「转人工核对」、404 分「轮次失效 / 设备未登记」、≥500「重试 + 去对话」、网络/超时「重试 + 回周报」 | `src/lib/reports/followup-ui.ts#L314`；`src/components/FollowupCard.tsx#L119` | `tests/ui/report-followup-fe06.test.ts#L242`、`#L256`、`#L265`、`#L276`、`#L292`；`tests/db/report-followup-fe06-wiring.test.ts#L155`、`#L167`；`08/09/10` 三张截图 | AC-21（回归/部分） |
| 9 | 取数失败不得伪造回答 | 错误态不渲染任何回答块（只渲染错误块），测试断言错误输出不含接口文案标记 `KB-0201` 与「最近一夜」 | `src/components/FollowupCard.tsx#L119`、`#L139` | `tests/ui/report-followup-fe06.test.ts#L242`；`evidence.json` 中 08/09/10 的 `bodyHasAnswer=false` | BE-06 §4.6「取数失败未做兜底」 |
| 10 | 不把人群分位带进周报位 | 组件只渲染 `answer.text`，不读取 `population` / `comparison`；人群追问在周报位仅显示服务端降级文案与自身历史 | `src/lib/reports/followup-ui.ts#L63-L77`（视图类型不含 population）；`src/components/FollowupCard.tsx` 全文 | `tests/ui/report-followup-fe06.test.ts#L151`；`13-population-390.png`（真实接口，无 P25/P50/P75） | FR-RPT-05 第 3) 条、S2 / FE-05 §3 |
| 11 | 不出现月报 / 30 天入口，不新增推送 | 入口文案与页面不出现「月报」「30 天」；追问只走 HTTP 与站内链接，无 `Notification` / `serviceWorker` / `push(` | `src/components/FollowupCard.tsx` 全文；`src/components/ReportFollowup.tsx#L52` | `tests/ui/report-followup-fe06.test.ts#L112`、`#L424`；`evidence.json` 全部 `bodyHasMonthly=false`、`bodyHas30Days=false` | FR-MON-10、FE-05 §3、AC-19（回归） |
| 12 | 文案无诊断、因果、分档、跨用户比较 | 组件自有文案与渲染结果均不含「因为 / 导致 / 所以 / 正常 / 异常 / 严重 / 轻度 / 确诊 / 治愈 / 疗效 / 比同龄人」 | `src/components/FollowupCard.tsx` 全文；`src/lib/reports/followup-ui.ts#L314` | `tests/ui/report-followup-fe06.test.ts#L448` | AC-28（回归/部分）、PD-02 文案 |
| 13 | 声明不折叠、不截断 | 按 `answer.disclaimers` 把首尾行识别为声明：SA-1 / SA-6 在正文前、SA-3 固定最后一段，均不参与首段截断 | `src/lib/reports/followup-ui.ts#L207`、`#L235` | `tests/ui/report-followup-fe06.test.ts#L90`；`02-answer-390.png`（SA-1 在正文前、SA-3 在最后） | `guard/disclaimers` 呈现硬规则（AC-01 回归） |
| 14 | 320 宽 + 1.5 倍字号不横向溢出 | 容器与行 `flex-wrap` / `min-w-0` / `break-words`，输入框 `min-w-0 flex-1`，不用 `whitespace-nowrap` / `truncate` / 固定 px 宽 | `src/components/FollowupCard.tsx#L112`、`#L194` | `tests/ui/report-followup-fe06.test.ts#L432`；`03-answer-320.png`、`04-answer-320-font150.png`、`09-error-403-320-font150.png`、`11-candidates-320-font150.png`（`horizontalOverflow=false`） | **AC-20a** |
| 15 | 触控 ≥44pt，active 与 focus-visible 到位 | 输入框 `min-h-input`、按钮 / 链接 `min-h-touch`；按压态 `active:bg-*`；焦点态交给全局 `:focus-visible`（不自造 `outline-none`） | `src/components/FollowupCard.tsx#L29`、`#L31`、`#L33`、`#L112` | `tests/ui/report-followup-fe06.test.ts#L432`；`evidence.json` 全部 `tinyTargets=[]`；`tests/ui/touch-44.test.ts` 逐元素门禁 | **AC-20a** |
| 16 | 接口接线可用（真实路由） | 前端请求体直接喂给 `POST /api/reports/followup` 即 200：落事件、锚点正确、候选 action 回填 `action_taken`；404 / 400 真实响应经错误映射仍可恢复 | `src/lib/reports/followup-ui.ts#L168`、`#L185` | `tests/db/report-followup-fe06-wiring.test.ts#L75`–`#L167`（真实路由 + PGlite） | BE-06 §2 / §3 |

**AC-16 说明：** 任务表把 FE-06 挂在 AC-16 下，但 AC-16 的测量口径（T-1）未定，按 `m2-scope.md` 不能在本任务判定通过。
本卡与周报正文同屏渲染、不新增首屏阻塞请求（追问只在点击后发一次 POST），最终判定归 QA-01。
**口径待统一：** `npm run acceptance` 当前的 AC-16 门禁只校验 L0 P95 ≤2000ms（`src/lib/acceptance/gates.ts`），
而 PRD / `m2-scope.md` 要求首字 P95 ≤1.5s、首屏可交互 ≤2.5s；两套口径不一致，由 M2-5 与 QA-01 最终确定。
本节只记录，不宣称 AC-16 通过。

**AC-19 说明：** 追问事件由 BE-06 落库（`rpt_insight_followup` + `followup_id` 幂等 + `followup_action` 三值）；
FE-06 只保证「同句重试不重复落事件」「候选 action 原样回传」，指标映射（MB-1~10）仍待 T-2 / QA-03，不在本任务判定。

## 3. 明确不在 FE-06 范围

| 编号 / 事项 | 归属 | 说明 |
|---|---|---|
| 月报 30 天本体与入口（FR-RPT-03） | 后续任务 | 页面与组件均不出现月报 / 30 天入口；`surface=monthly` 仍 400 |
| 人群数据源与样本口径（D-9） | 运营 + 合规 | 接口恒按来源不可标注降级；周报位不展示分位 |
| 追问事件属性与路由判定 | BE-06 / RE-04 | FE 不重算路由、不写 `followup_type` / `followup_action` |
| 晨间摘要上的追问入口 | 未立项 | 容器已支持 `anchorReport="morning"`，但本轮只挂周报位，不新增第二入口 |
| 会话上下文按用户隔离（BE-10） | M2-4 | FE 只传 `sessionId`（`sessionStorage`），不引入账号体系 |
| AC-16 / AC-25 最终判定 | QA-01 / M2 记录 | 本任务只提供界面与交互证据 |

## 4. 证据与验证

### 4.1 用例

| 文件 | 用例数 | 覆盖 |
|---|---|---|
| `tests/ui/report-followup-fe06.test.ts` | 31 | 首段 120 字与声明不折叠；入口与回答；候选卡单屏 ≤2 与前后翻页；动作原样回填；五类错误态；请求接线与幂等键；重试只针对本次失败请求；状态提示 aria-live；落点顺序；视觉 token 与文案禁区 |
| `tests/db/report-followup-fe06-wiring.test.ts` | 6 | 真实路由 + PGlite：前端请求体直接可用、锚点继承、同轮重试不推进轮数、三张候选 action 回填、404 / 400 错误映射 |

### 4.2 真实浏览器渲染证据（含 mock 披露）

> **重要披露：** 01–07、11–13 走**真实接口**（dev server + PGlite 种子 30 夜）；
> **08 是 mock 的 500**（真实接口不会稳定产生 500），响应体是**手写的** `{"error":"internal_error"}`，不是真实接口返回；
> **09 是 mock 状态码 403、响应体取自真实接口返回**（`fixtures.json#errors.deviceNotOwned`）；
> **10 是 mock 的 fetch 失败**（网络失败无法在本地稳定复现）。
> mock 只替换响应，不改组件逻辑；「真实浏览器」指 Chrome headless（CDP 设视口与页面字号）。
>
> **`posts=[]` 的读法：** 08/09/10 的 `posts=[]` **不代表没有发请求**。三个 mock 脚本在 `fetch` 外层直接返回
> mock 响应（08/09）或 reject（10），`instrumentScript` 的请求记录只包裹真实网络调用，因此拦截掉的请求不会进 `posts`。
> 组件在这三个场景里各自发了一次 `POST /api/reports/followup`（被 mock 拦截）；01 的 `posts=[]` 才是「未提交、不发请求」。
> 真实请求记录见 02/06/07/12/13。

| 文件 | 响应来源 | 场景 | 观察点 |
|---|---|---|---|
| `01-entry-390.png` | 真实接口 | 390 宽，未追问 | 入口在对比基线卡之后、页脚之前；无月报 / 30 天入口；未提交、不发请求（`posts=[]`） |
| `02-answer-390.png` | 真实接口 | 390 宽，问「AHI 是什么意思」 | 首段 96 字；SA-1 在正文前、SA-3 在最后；「回到原指标」指向 `/reports/metric?m=ahi` |
| `03-answer-320.png` | 真实接口 | 320 宽 | 卡片宽 288px，`docScrollWidth=320`，无横向溢出 |
| `04-answer-320-font150.png` | 真实接口 | 320 宽 + 1.5 倍字号 | 首段仍 96 字，无溢出、无 `undefined` |
| `05-candidates-390.png` | 真实接口 | 连续两轮未解决（「今晚吃什么」→「明天下雨吗」） | 单屏 2 张候选卡 + 「换一批建议」；未解决轮数 2 |
| `06-action-backfill-390.png` | 真实接口 | 点候选卡「找人工」 | 请求带 `action=handoff`；界面「已记下你要「找人工」」+ 落点 `/handoff` |
| `07-duplicate-390.png` | 真实接口 | 同一句再问一次 | 两次 200；提示「这一轮刚才已经问过…未解决轮数不重复累计」 |
| `08-error-500-390.png` | **mock 500（手写 body）** | 取数失败 | 只显示错误说明 + 重试 / 去对话；无任何回答文本；请求被 mock 拦截，故 `posts=[]` |
| `09-error-403-320-font150.png` | **mock 403**（真实响应体） | 设备不属于当前账号 | 「这台设备不在当前账号下」+「转人工核对」；320 + 1.5 倍字号不溢出 |
| `10-error-network-320.png` | **mock 网络失败** | fetch reject | 「网络没连上」+ 重试 / 回周报；无伪造回答 |
| `11-candidates-320-font150.png` | 真实接口 | 320 + 1.5 倍字号，候选卡 | 单屏 2 张；按钮不溢出、可点元素 ≥44pt |
| `12-action-backfill-320.png` | 真实接口 | 320 宽，点「看趋势」 | 请求带 `action=view_trend`；「已记下」+ 落点 `/reports` |
| `13-population-390.png` | 真实接口 | 问「我和同龄人比怎么样」 | 只显示「暂无可靠人群参照」与服务端文案；无 P25/P50/P75 |

`evidence.json` 逐场景记录 `mode`（`real` / `mock-error-500` / `mock-error-403` / `mock-network`）、视口、`docScrollWidth`、
`leadLength`、`candidatesShown`、可点元素尺寸、文案断言值与追问请求（`action` / `question` / `followupId`）。

### 4.3 夹具与复现

| 文件 | 作用 |
|---|---|
| `docs/m2/fe-06/build-fixtures.ts` | 用**真实路由** + PGlite 种子生成夹具：指标 / 人群 / 连续未解决 / 重复请求 / 高危短路，以及 400 / 403 / 404 真实错误响应体 |
| `docs/m2/fe-06/fixtures.json` | 已入库的接口响应（非手写 payload），供组件测试与浏览器 mock 复用 |
| `docs/m2/fe-06/capture-browser.mjs` | 重拍 01–13，写入 `evidence.json`，并校验：无溢出、无 `undefined`、无分位、候选 ≤2、首段 ≤120 字、错误态无伪造回答 |
| `docs/m2/fe-06/evidence.json` | 各场景 `mode`、视口、尺寸、文案断言值与请求记录 |
| `docs/m2/fe-06/*.json`（01–13 同名） | 单场景的 DOM 文本、尺寸与请求快照 |

复现命令（Linux 需覆盖 `.npmrc` 的 Windows script-shell）：

```bash
# 1) 生成夹具（独立临时 PGlite，避免与 dev server 抢锁）
rm -rf /tmp/fe06-fixtures-db
PGLITE_DIR=/tmp/fe06-fixtures-db DB_AUTO_SEED=0 \
  ./node_modules/.bin/tsx docs/m2/fe-06/build-fixtures.ts

# 2) 启动 dev server（本机有 http_proxy，脚本内已用 --no-proxy-server 直连）
PGLITE_DIR=/tmp/fe06-dev-db npm run dev --script-shell=/bin/bash -- --port 3106
node docs/m2/fe-06/capture-browser.mjs

# 3) 门禁
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run verify:pg --script-shell=/bin/bash
```

## 5. 需产品 / 运营 / 医学确认项

| # | 事项 | 本轮处理 | 需谁确认 |
|---|---|---|---|
| 1 | 报告侧追问入口的位置与文案 | 放在对比基线卡之后、页脚之前，标题「报告内追问」+ 一句能力边界说明；是否更靠前需产品确认 | 产品 + 合规（PD-02） |
| 2 | 首段 120 字的截断口径 | 只截正文首段，声明（SA-1/SA-2/SA-3/SA-6）不折叠；截断处补「…」并给「展开完整解释」 | 产品 + 医学 |
| 3 | 候选卡 3 张、单屏 2 张的翻页方式 | 「换一批建议」/「上一批建议」前后翻，单屏最多 2 张，候选总数不变；是否需要一次展示 3 张需产品确认 | 产品 |
| 4 | 同一句重复提问被服务端判为重放 | 按 BE-06 派生键处理并显式提示；若产品希望「同句再问算新一轮」，需改 BE-06 派生口径 | 产品 + 数据（AC-19） |
| 5 | 动作回填后是否自动跳转 | 本轮只给「已记下 + 落点」由用户点击，不自动跳转；自动跳转需产品确认 | 产品 |
| 6 | 「回到原指标」是否直接滚动到图表锚点 | 本轮用接口 `anchor.path` 做页面跳转；`anchorId` 的滚动定位可与 FE-01 统一后再做 | 产品 + 前端 |

## 6. 已知差异登记（只登记，不改冻结文档）

1. `docs/m2/m2-task-breakdown.md#L41` 把 FE-06 的 AC 列写 `AC-16`；因 T-1 测量口径未定、且 `npm run acceptance` 当前的 AC-16 门禁只校验 L0 P95 ≤2000ms（与 PRD 的首字 1.5s / 首屏 2.5s 不一致），本文件按第 2 节逐条映射，AC-16 只记录事实、不判定通过；口径由 M2-5 统一（当前状态：口径待统一，同 FE-05 §2 说明）。
2. `docs/m2/m2-architecture-review.md` 的 D-02 旧编号把 `FE-05` 与 `BE-06` 一起记为「报告内追问下钻」；任务表已把 FE-05 定为「对比基线展示」、FE-06 为「追问下钻交互」，本分支按任务表执行，差异建议 M2-5 门禁统一。
3. `docs/m2/be-06-followup-drilldown.md` §1 注明「不做 FE-06 界面」；本分支承接该交接，未修改 BE-06 任何字段与语义。
4. BE-06 响应含 `reportType` / `surfaceRole` / `reportTypeNote` 契约字段，FE-06 不读取、不展示（周报位不出现报告类型术语），行为不变。
5. 追问会话上下文仅按 `sessionId` 索引（BE-06 §5 遗留 P2）；FE 用 `sessionStorage` 生成会话标识，未做用户隔离，承接 BE-10 / FR-CHAT-09。
6. **遗留项（只登记，不在本任务修）：L0 安全首句重复。** 命中 L0 安全前置时，回答正文开头的安全首句与声明注入的 SA-6 安全首句会重复出现；这是 M1 既存行为，对话链路同样存在（非 FE-06 独有）。属话术 / 合规口径，需 **M2-5 或合规确认**后统一去重；本任务不改 `guard/**` 判定与声明注入逻辑，也不在前端截断安全首句。
