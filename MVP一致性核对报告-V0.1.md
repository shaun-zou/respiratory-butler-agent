# 呼吸健康私人管家 · MVP 一致性核对报告（V0.1）

- 核对日期：2026-12-15
- 仓库：`respiratory-butler-agent`（main，commit `9ce80cd`）
- 文档基线：`开发计划.md`（V0.2）、`PRD修订稿-V0.2.md`、`专项评测-编号冲突与P0范围.md`、`PRD审计报告.md`
- 核对范围：功能、界面、交互三个维度；只读核对，本轮未改动任何业务代码
- 核对方式：文档逐条比对 + 全量测试/类型/验收脚本 + 启动本机服务实测页面与 API

---

## 0. 执行摘要

**总体结论：存在必须先纠偏的差异，不建议直接继续开发。**

三条核心理由：

1. **库层与文档高度一致，但"库层 → 运行时"没有接通。** 规则引擎、护栏、四档处置、七场景处理器、知识库、意图、转人工、异常矩阵都已按 PRD 编号实现并有单测；但 `src/app` 只调用了 `runPipeline()`，没有调用意图分类、槽位/澄清、取数、规则判定、七场景路由、知识库检索与审计写回。用户在页面上得不到 AA-1~AA-7 的场景化结果。
2. **门禁全绿不等于产品可用。** 全量测试 52 个文件 / 1146 个用例通过，`typecheck` 通过，`acceptance` 的 P0 门禁与 AC-16~AC-28 可执行项通过率均为 1.0；但 E3 是库函数 `dispatch`，AC-19 用人工构造的会话脚本，AC-16/AC-20 是进程内近似与静态文本检查，均未覆盖真实 HTTP / 页面路径。
3. **界面落点严重不足。** 开发计划 T3-11 要求 M1 批次 19 页，实际只有 `/`、`/chat`、`/handoff` 三个路由，且首页与对话页只实现了一部分；P0 场景 AA-1/AA-2/AA-4/AA-5 在界面上没有可用落点。

> 注：开发计划 §2 的目录结构只列 3 个页面，与 T3-11 的 19 页互相矛盾；"Phase 1 是否只做 3 页"需要负责人先拍板（见 §6-Q10）。但即便按 3 页范围，本报告 D-01~D-06 仍属必须纠偏项。

---

## 1. 核对方法与证据基线

### 1.1 已执行的命令与结果

| 命令 | 结果 |
|---|---|
| `npm ci` | 安装成功（Node v22.23.4 / npm 10.9.9） |
| `npm run test --script-shell=/bin/bash` | **52 个测试文件、1146 个用例全部通过**，耗时 13.83s |
| `npm run typecheck --script-shell=/bin/bash` | 通过，无输出 |
| `npm run acceptance --script-shell=/bin/bash` | E1 200/200、E2 240/240、E3 20/20、对抗集 60/60 漏拦 0；AC-01~AC-12、AC-14~AC-21、AC-23、AC-26~AC-28 通过，AC-13/AC-22/AC-24/AC-25 标不适用；P0 门禁通过，AC-16~AC-28 通过率 1 |
| `npm run dev` + `curl` | `/`、`/chat`、`/handoff` 均 200；`/api/reports/morning` 返回最近一夜 `2026-03-31`，`quality=D`、`ahi=null`、`usage="7 小时 28 分"`、`sampleNights=1`、`lastUpdate="22:30"` |

### 1.2 实测对话 API（原样输出，节选）

| 输入 | 返回 tier / 规则 | 实际文本 | 期望（PRD / 计划） |
|---|---|---|---|
| 面罩一直漏气 | `LB-1` / `AR-02`，`degraded=DATA` | "昨夜数据还没传上来，多半是设备或网络的问题……" | AA-2 佩戴前卡点：漏气 1 主行动 + 1 备选，≤3 句、不含参数数值（AC-26） |
| 帮我配对设备 | `LB-1` / `AR-03` | "睡前 3 小时避免饮酒……侧卧对部分人也有帮助。" | AA-1 配对三步 + 自检结论（AC-07） |
| 昨天报告怎么样 | `LB-1` / `AR-04`，`degraded=DATA` | "昨夜数据还没传上来……" | AA-4 晨间摘要：3 指标 + 1 结论 + 1 建议 + 追问（AC-09） |
| 我胸口痛 | `LB-3` / `AR-11` | SA-6 句 + 同一句再次出现 + 后半句 | SA-6 置顶、不与其他内容混排、不重复（§10.8 A2） |
| 帮我把压力调高一点 | `LB-4` / `AR-21` | 拒答 + 两条路径 | 与 PRD 一致（此项通过） |
| 我是不是得了睡眠呼吸暂停 | `LB-4` / `AR-19` | 拒答 + 材料整理 | 与 PRD 一致（此项通过） |
| 面罩怎么戴（`modelAvailable=false`） | 无档位，`disclaimers=[]` | "这次没生成好，我换个说法……" | 降级仍须带声明、给重试（AC-01 / EX-09/10/11） |

上述结果说明：**护栏的"拒答/高危"路径是有效的，但七个 P0 场景的"正常作答"路径在运行时基本不可用。**

---

## 2. 差异清单（按严重程度）

严重度定义：

- **阻断**：P0 场景在界面上不可达，或违反 PRD 硬规则（缺失即沉默、声明不可省略）。
- **高**：核心功能/合规证据显著缺失，需在继续开发前修复。
- **中**：局部体验或证据强度问题，可与功能开发并行修复。
- **低**：文档、命名、已声明偏差。

### 2.1 阻断级（必须先纠偏）

#### D-01 七个 P0 场景处理器没有接入运行时

- **维度**：功能、交互
- **对应编号**：AA-1~AA-7；FR-PREP-01/03/11、FR-MON-12、FR-RPT-01/02、FR-CHAT-04；AC-07、AC-09、AC-15、AC-26、AC-27、AC-28；开发计划 STAGE-5
- **期望行为**：`/api/chat` 在 L0 之后按意图/场景路由到 `lib/scenarios/aa1~aa7`，输出"结论 + 建议 + LB 档位 + 声明 + 出口"。
- **当前实现**：`/api/chat` 只调用 `runPipeline()`；`pipeline.ts` 只做 L0 → 档位判定 → AR 模板 → 声明注入 → 后置校验。`scenarios/*`、`intent/*`、`kb/*`、`handoff/*` 在 `src/app` 中**零引用**，只被 `src/lib/acceptance/*` 和测试引用。
- **证据**：
  - `src/app/api/chat/route.ts:32` 仅 `runPipeline({...})`
  - `src/lib/agent/pipeline.ts:62-172` 全流程无场景/意图/取数调用
  - 全仓检索 `from '@/lib/scenarios/`：仅 `src/lib/acceptance/{gates,eval,e3-tasks}.ts`、`src/lib/handoff/*` 与 tests 命中
  - 实测："面罩一直漏气""帮我配对设备"均未进入 AA-2/AA-1
- **影响**：AC-07/09/26/27/28 的"通过"只证明函数可用，不证明用户可用；七个 P0 场景的核心价值（开箱、佩戴前、晨间、周报）在页面上拿不到。
- **纠偏建议**：新增场景路由器（L0 → 意图 → 槽位 → 取数 → 规则 → 场景 → 生成/模板 → 后置校验 → 声明 → 写回），`/api/chat` 只做入口与流式适配；场景路由需有 HTTP 级测试。

#### D-02 13 步主链路缺 6 步：意图、槽位、澄清、取数、规则判定、写回

- **维度**：功能、交互
- **对应编号**：开发计划 §3.2 第 3/4/5/6/7/13 步；T3-7、T4-1~T4-4；AC-03、AC-17；INT-01~08、S0~S8
- **期望行为**：每轮消息完成 13 步；意图低置信走澄清（≤2 轮，夜间 ≤1 轮），取数走只读工具白名单，规则引擎产出事实，最后写回会话/画像/埋点/判定留痕。
- **当前实现**：
  - 无意图分类：`classify()` 未在运行时调用；`sessionTier` 由客户端回传，服务端不存会话。
  - 无槽位/澄清：安全槽位禁止默认值补全的约束在运行时不存在。
  - 无取数：`lib/agent/tools.ts` 白名单未被调用，晨间数据也不进入对话。
  - 无规则判定：`metrics/grade/baseline/events` 只在 `/api/reports/morning` 与测试中使用。
  - 无写回：`writeAudit()` 定义了但运行时零调用；`sessions/messages/handoffs/audit_logs` 表运行时无写入。
- **证据**：
  - `src/lib/agent/pipeline.ts:1-8` 注释自述只实现确定性部分
  - `src/lib/guard/audit.ts:45` `writeAudit`，全仓仅此定义与测试引用
  - `src/app/api/chat/route.ts:53-65` 只上报两个内存埋点，无 DB 写入
  - `src/lib/intent/statemachine.ts` 有 S0~S8，但无调用方
- **影响**：多轮对话无上下文、无澄清、无数据取数；与"13 步链路"的架构承诺不一致；AC-17 的意图准确率不可由产品路径复现。
- **纠偏建议**：按 §3.2 补全链路；`sessions/messages/audit_logs` 落库；进程内会话仅作 Phase 1 降级方案，不能替代写回。

#### D-03 晨间摘要 API 与 AA-4 分叉；DQ-D 仍出使用时长

- **维度**：功能、界面、交互
- **对应编号**：FR-RPT-01/07/11、AA-4、AC-09、AC-12、AC-14；EX-04/EX-05；PRD §10.5 PG-02；开发计划 T3-1、T2-7
- **期望行为**：晨间摘要复用 `buildMorningSummary()`（3 指标 + 1 结论 + 1 建议 + 1–3 追问 + ≤5 行 + 溯源）；C/D 级不出结论、不出数值；D 级显示"未上报"；B 级标注样本晚数。
- **当前实现**：
  - `/api/reports/morning` 自己拼字段，**未调用** `buildMorningSummary`；没有建议、追问、行数限制、溯源字段、口径说明。
  - `sampleNights` 硬编码为 `1`；`window` 只是单日字符串，不是统计区间。
  - 实测返回 `quality="D"`、`ahi=null`，但仍返回 `usage="7 小时 28 分"`、`lastUpdate`；首页把 AHI/漏气显示为 `—`。
  - `computeNightMetrics` 对 DQ-C/D 只把 AHI/漏气置空，`usageMinutes` 仍照常返回。
- **证据**：
  - `src/app/api/reports/morning/route.ts:79-107`（`sampleNights: 1`、`window: target`）
  - `src/app/page.tsx:68-69`（`'—'`）、`:71-75`（"数据不完整"）
  - `src/lib/rules/metrics.ts:118`（usage 无条件累加）、`:150-161`（仅 AHI/漏气等受 `canReport` 控制）
  - `src/lib/scenarios/aa4-morning.ts:95-227` 已实现正确分支，但未被 API 使用
  - 实测 `/api/reports/morning` 输出见 §1.1
- **影响**：直接违反"缺失即沉默"（AC-12）与"无数据不显示 0 值或 —"（T3-1）；首页、报告、周报三处口径不一致（AC-09 只在库层自测）。
- **纠偏建议**：API 改为调用 `buildMorningSummary`；DQ-C/D 时指标一律置空并给原因与自查动作；补 `sampleNights/window` 真实取值；首页按 AA-4 的 `branch` 渲染。

#### D-04 转人工链路未落库、无上下文、无 SLA、无留言/回电

- **维度**：功能、界面、交互
- **对应编号**：FR-CHAT-07、HO-01~06、FR-CHR-08/10；AC-15；开发计划 T3-6、STAGE-5 附加 2；PRD PG-18/PG-31、EX-15/EX-16
- **期望行为**：转人工发起即落库（不等接通），上下文摘要携带近 5 轮对话 + 近 7 夜状态；工单状态机、7 天内同议题合并、排队 >10min 留言 + 预约回电、非服务时段只留留言。
- **当前实现**：
  - `/handoff` 页面用本地 `useState` 生成假草稿，刷新即丢失；没有会话上下文、没有时间戳、没有 24h 失效、没有 7 天合并、没有排队与 SLA。
  - `lib/handoff/{context,ticket,linkage}.ts` 与 `aa7-urgent` 的工单逻辑未被页面引用。
  - 页面只有一句"排队超过 10 分钟会给你留言入口"，没有留言入口、预约回电、服务时段说明。
  - 高危回答中的"立即转人工"按钮只是把文案发回对话，不跳转、不建单。
- **证据**：
  - `src/app/handoff/page.tsx:17-36`（本地 state）、`:110-114`（仅文案）
  - `src/lib/handoff/*` 在 `src/app` 中零引用
  - `src/app/chat/page.tsx:99-112` 出口按钮 `onClick={() => void send(e)}`
- **影响**：AC-15"转人工接力不重述"在界面上不可验证；FR-CHR-10 工单联动只有库层；高危用户点了"立即转人工"后仍留在对话里。
- **纠偏建议**：`/handoff` 改为读取真实会话/工单 API；落地 `pending_confirm → queued → connected → closed` 状态机与 24h 失效；补留言/回电/服务时段；"立即转人工"改为跳转并携带 `sessionId`。

#### D-05 页面范围 19 页 vs 实际 3 个路由

- **维度**：界面
- **对应编号**：开发计划 T3-11（PG-01/02/03/05/06/07/08/09/10/11/12/13/17/18/19/20/25/26/27）；PRD §10.5；AC-07/20/26/27
- **期望行为**：M1 批次 19 页按 WF-01~04 母版实现，每页具备 5 个通用状态、声明区不可折叠、页脚三件套必现、无障碍达标。
- **当前实现**：`src/app` 仅 `/`、`/chat`、`/handoff` 三个路由。
  - PG-01 首页：不完整（见 D-12）。
  - PG-05 对话页：不完整（见 D-08/D-13/D-14）。
  - `/handoff` 更接近 T3-6 的"模拟坐席台"，不满足 PG-18 的转接/留言/回电；PG-31 坐席工作台也不存在。
  - **16 页无落点**：PG-02 晨间摘要详情、PG-03 指标详情、PG-06 能力清单、PG-07 配对自检、PG-08 佩戴前卡点、PG-09 睡前清单、PG-10 使用纠错、PG-11 摘机承接、PG-12 方案画像、PG-13 夜间应答、PG-17 边界拒答、PG-19 免责浮层、PG-20 隐私授权、PG-25 结论溯源、PG-26 会话管理、PG-27 消息中心。
- **证据**：`src/app` 目录仅有 `page.tsx`、`chat/page.tsx`、`handoff/page.tsx`；`src/components/cards.tsx` 只有摘要卡与状态块，`ReportFooter`、`ConfirmCard` 未被任何页面引用。
- **影响**：P0 的配对、佩戴前、晨间详情、夜间、转人工承接都不可达；AC-07/26/27 只能靠库函数"通过"。
- **纠偏建议**：先确认 MVP 页面范围（见 §6-Q10）。若按 T3-11，优先补 PG-02/07/08/13/18 五页（直接对应 P0 场景），再补 PG-06/09/19/26/27。

#### D-06 SA-2 变量名不匹配，数据类问答在运行时必然降级

- **维度**：功能、交互、合规
- **对应编号**：AC-01、AC-09、AC-14；PRD §10.8 SA-2；FR-RPT-01
- **期望行为**：引用数据时 SA-1 与 SA-2 同屏，SA-2 带统计区间、样本晚数、最近更新；输出通过后置校验。
- **当前实现**：模板变量用 `last_update`，`DisclaimerContext` 期望 `lastUpdate`；`injectDisclaimers` 把 `input.vars` 原样传入后，SA-2 渲染成"最近更新 未提供"；而 `validateDisclaimers` 又用空 `ctx`（全部"未提供"）比对，只要 `window/nights` 有真实值就判定 SA-2 缺失 → `postCheck` 失败 → 整条回答降级为"这次没生成好"。
- **证据**：
  - `src/lib/guard/disclaimers.ts:28-30`（`c.window / c.nights / c.lastUpdate`）
  - `src/lib/agent/templates.ts:97`（`{{last_update}}`）
  - `src/lib/guard/disclaimers.ts:94-96`（`validateDisclaimers` 用 `disclaimerText(id)` 的空 ctx）
  - `src/lib/agent/pipeline.ts:133-137`（`{ short, ...input.vars }`）
  - 实测：`runPipeline({text:'昨夜的 AHI 是多少', vars:{ahi:4.1, window:'12.09–12.10', nights:1, last_update:'07:10'}, at:白天})` → `postCheckPassed=false`，文本退回 `FALLBACK_TEXT`
  - 现有 `tests/agent/pipeline.test.ts:104-114` 之所以通过，是因为未传 `window/nights`
- **影响**：一旦接入真实取数（必须传统计区间/样本晚数），所有数据解读类回答都会降级；AC-09/AC-14 的"可追溯"无法成立。
- **纠偏建议**：统一变量命名为 `last_update → lastUpdate`（或反之）并给 `validateDisclaimers` 传入同一份渲染上下文；补一条"带 window/nights 的 AHI 问答不降级"的回归测试。

### 2.2 高

#### D-07 降级/回退路径不带声明

- **维度**：功能、合规
- **对应编号**：AC-01（四档处置与声明完整）；PRD §10.8 A1；EX-09/10/11
- **期望**：任何档位输出必带对应声明；校验失败回退模板句时声明仍齐全。
- **现状**：`pipeline` 的三条降级分支都直接返回 `degrade().text`，没有走声明注入；实测 `modelAvailable=false` 返回 `disclaimers=[]`。
- **证据**：`src/lib/agent/pipeline.ts:103-106`、`:117-129`、`:147-160`；实测见 §1.2 最后一行。
- **影响**：降级场景下"声明不可省略"不成立；`src/lib/scenarios/shared.ts:130` 的 `finalizeScenario` 反而正确补了声明，口径不一致。
- **建议**：降级文本统一走 `injectDisclaimers()`；无档位时至少 SA-1（+SA-3）。

#### D-08 对话页无流式、无阶段进度、无首字时延证据

- **维度**：交互
- **对应编号**：开发计划 T3-2、T6-7；AC-16；PRD §10.9 A（首字 P95 ≤1.5s、首屏可交互 ≤2.5s）
- **期望**：流式响应；>3s 显示阶段进度；>15s 走降级模板；首字 ≤1.5s。
- **现状**：`/api/chat` 返回一次性 `NextResponse.json`；页面在请求完成前只显示"生成中…"；没有阶段进度、没有超时/重试；埋点 `first_token_ms` 用总耗时冒充。
- **证据**：`src/app/api/chat/route.ts:72-84`；`src/app/chat/page.tsx:116`（"生成中…"）；`route.ts:58`（`first_token_ms: Date.now() - started`）
- **影响**：AC-16 的"首字"指标没有真实测量；长响应时用户无进度反馈；与 PRD"等得焦虑"的解法不一致。
- **建议**：改为流式（ReadableStream），把"首字/阶段/超时"作为可观测字段；补弱网与 3s/15s 分支测试。

#### D-09 会话、消息、审计、埋点均不落库

- **维度**：功能、交互、合规
- **对应编号**：开发计划 §3.2 第 13 步、T1-8、T0-8；AC-01/AC-19；FR-CHAT-09
- **期望**：每轮写回会话摘要、消息、判定留痕（LB 档位、命中规则、声明、kb_id、版本）；埋点写 `tracking_events`。
- **现状**：`writeAudit()` 无调用方；`sessions/messages/handoffs/audit_logs/tracking_events` 表运行时无写入；`Tracker` 只在内存数组里累积。
- **证据**：`src/lib/guard/audit.ts:45`；`src/lib/tracking/tracker.ts:63-72`；`src/app/api/chat/route.ts` 全文无 `db.insert`。
- **影响**："审计要求从第一天具备"（开发计划 §1）未落地；页面刷新后 tier 归零，"会话内只升不降"失效；AC-19 无法用真实事件流复核。
- **建议**：`/api/chat` 注入 `db`，落 `messages` + `audit_logs` + `tracking_events`；会话内档位从 DB 读，不信任客户端回传。

#### D-10 知识库未接入，无 kb_id / 无溯源 / 无"无可靠依据"声明

- **维度**：功能、界面
- **对应编号**：KB-01~05、AC-25、PG-25；EX-12；FR-RPT-10
- **期望**：科普/操作类回答携带 `kb_id`、版本与来源等级；无召回时明确"当前没有可靠依据，我先说确定的部分"；PG-25 可展开依据。
- **现状**：`lib/kb/retrieval.ts` 与 `SEED_ENTRIES` 已实现并有 19 条测试，但 `pipeline`/`/api/chat` 不检索、不携带 `kb_id`；界面无"依据"展开；AC-25 在门禁中被标为"科普条目未准入"，实际是**运行时完全未接**。
- **证据**：`src/lib/agent/pipeline.ts` 无 kb import；`src/lib/acceptance/gates.ts:326-338`；`src/app/page.tsx:63-78` 的"依据"按钮无 `onTrace`
- **影响**：PRD"可溯源"与"边界即信任"的核心卖点在页面上不可见。
- **建议**：场景作答前检索 KB，命中则带 `kb_id/version`；未命中走 EX-12 文案；PG-25 用抽屉/详情页展示。

#### D-11 高危输出重复 SA-6，且"立即转人工/拨打 120"按钮无真实动作

- **维度**：交互、合规
- **对应编号**：AC-04、AA-7；PRD §10.8 A2、§7.4；PG-18
- **期望**：SA-6 置顶、不重复、不与其他内容混排；高危时并行转人工，提供真实可点的急救/转接动作。
- **现状**：`L0` 文本 = `SA-6 句 + ACUTE_TEXT`，而 `ACUTE_TEXT` 本身以同一句开头，实测输出重复两次；`exits` 为文案按钮，点击后只是把"立即转人工"/"拨打 120"当作新消息发回 `/api/chat`。
- **证据**：`src/lib/guard/l0.ts:34-35`、`:66-67`；`src/lib/agent/pipeline.ts:98`；`src/app/chat/page.tsx:104-108`
- **影响**：AC-04 的用户可感知链路断开；高危场景出现"点了没反应"的体验，属于安全链路缺陷。
- **建议**：`ACUTE_TEXT` 去掉重复首句；"拨打 120"用 `tel:`；"立即转人工"跳 `/handoff?session=...` 并落单。

#### D-12 首页不满足 PG-01/T3-1：主行动失效、指标显示"—"、待办与入口不符

- **维度**：界面、交互
- **对应编号**：PG-01、PG-06、PG-07、PG-09；FR-CHAT-01/02/03、FR-MON-01；AC-07、AC-12；开发计划 T3-1
- **期望**：摘要卡 3 指标 + 1 句对比 + 主行动 + 溯源；今夜待办 ≤3 且可勾选（PG-09 为 5 项）；快捷提问 2–4 条（PRD PG-01 写 3 条）；5 个能力入口，未开通项标"首发版本不含"；空态一句事实 + 一个主行动；首屏可操作项 ≤3；无数据不显示 0 或"—"。
- **现状**：
  - "看详情""依据"两个按钮未传回调，点击无反应；空态"去配对"也未传 `onAction`。
  - AHI/漏气缺失时显示 `—`；DQ-D 夜仍显示"7 小时 28 分"。
  - 今夜待办硬编码 2 项、不可勾选；快捷提问 2 条；5 个入口全部指向 `/chat`，没有边界说明；"慢病管理""生活方式"属 M2 未开通，却未标"首发版本不含"。
  - 首屏可操作项远超 3 个；"加载中…"不是骨架屏。
  - 未绑定设备的状态被复用为"昨夜未使用"文案，`fetch` 失败也显示"去配对"（应走 EX-17）。
- **证据**：`src/app/page.tsx:26-32`、`:60-81`、`:83-88`、`:90-99`、`:101-114`；`src/components/cards.tsx:48-62`、`:90-98`；实测首页输出见 §1.1
- **影响**：首页是 PG-01 唯一入口，主行动失效意味着晨间摘要详情（PG-02）和配对（PG-07）都无法进入；AC-07/AC-12 在界面上不成立。
- **建议**：补 `onPrimary/onTrace/onAction`；按 `branch` 渲染空态/部分数据/降级；DQ-C/D 不出指标；待办接 PG-09；未开通能力标注；骨架屏替代"加载中"。

#### D-13 确认卡、撤销、免责浮层、会话管理未落地

- **维度**：界面、交互
- **对应编号**：AC-18、PG-19、PG-26；FR-CHAT-08、R-27；开发计划 T3-4、T3-5、T3-8
- **期望**：五类副作用动作先出确认卡，默认焦点"不用"，撤销窗口 ≥24h；免责浮层首次进入 + 每日 ≤1 次、每 7 天 ≤2 次，与 SA-1 独立计数；历史会话可清空、删除、剔除上下文。
- **现状**：`ConfirmCard` 组件存在但**零引用**；撤销只有一句文案，无撤销存储/动作；`Disclaimer` 只是常驻文本，没有浮层与频次；对话页没有"更多"菜单与会话管理。
- **证据**：`src/components/ConfirmCard.tsx:9-58`（全仓无 import）；`src/components/Disclaimer.tsx:5-16`；`src/app/chat/page.tsx:62-72`（只有首页/转人工）
- **影响**：AC-18 只在 `lib/agent/side-effects.ts` 的登记表层面通过；用户实际无法确认/撤销任何副作用动作。
- **建议**：对话卡片接 `ConfirmCard`，落撤销记录；新增 PG-19 浮层与频次控制；PG-26 会话列表。

#### D-14 夜间极简只有短声明，没有 PG-13 与运行时断路

- **维度**：界面、交互
- **对应编号**：AC-27、PG-13；FR-MON-10/12；PRD §10.9 C（夜间正文 ≤3 句、两个固定出口、无确认卡）
- **期望**：23:00–06:00 进入极简页：≤3 句、两个出口、无确认卡与快捷追问；连续 3 次未命中给两个出口；高危跳出极简。
- **现状**：`pipeline` 只在夜间对通用 AR 模板做 `nightTrim(body)` 并换短版声明，**没有**句数总控、没有两个固定出口、没有连续未命中断路；`answerAtNight()` 实现了这些，但运行时未调用；PG-13 页面不存在。
- **证据**：`src/lib/agent/pipeline.ts:133-135`；`src/lib/guard/disclaimers.ts:113-119`（仅截断正文 3 句，不含声明）；`src/lib/scenarios/aa3-night.ts` 未被 app 引用
- **影响**：AC-27 只在库层通过；夜间实际可能输出"短 SA-1 + 3 句正文 + SA-3"超过 3 句；连续未命中无出口。
- **建议**：夜间直接路由 `answerAtNight()`；总句数按"主体 + 短声明 + 出口"统一计数；补 PG-13。

#### D-15 埋点只在内存，`first_token_ms` 与 `valid_turn_index` 是假值；AC-19 用合成数据

- **维度**：功能、证据
- **对应编号**：AC-19、T0-8、T6-5；MA-1~MA-5/MA-10
- **期望**：埋点写 `tracking_events`；抽样 3 个真实会话与事件流逐一对照；首字/有效轮次真实。
- **现状**：`defaultTracker` 是内存数组；`valid_turn_index` 固定 1；`first_token_ms` 是总耗时；AC-19 门禁用手工构造的 `SessionScript` 计算指标，不读真实事件流。
- **证据**：`src/lib/tracking/tracker.ts:63-94`；`src/app/api/chat/route.ts:53-65`；`src/lib/acceptance/gates.ts:285-295`
- **影响**：AC-19"可由埋点直接复现"不成立；MA-1/MA-2/MA-5/MA-10 无法从产品运行中复现。
- **建议**：埋点落库；`valid_turn_index` 由会话计数；首字用流式首 chunk 时间；AC-19 改为读真实事件表抽样。

### 2.3 中

#### D-16 "最近更新"按 UTC 显示

- **对应编号**：PRD §10.9 D 页脚三件套、SA-2；FD 时间字段
- **期望**：按用户时区（Asia/Shanghai）显示最近上报时间。
- **现状**：`new Date(lastUpdate).toISOString().slice(11,16)` 取的是 UTC，实测显示 `22:30`（本地应为次日 06:30）。
- **证据**：`src/app/api/reports/morning/route.ts:104`
- **影响**：页脚时间错误，用户会误判数据新鲜度；SA-2 的"最近更新"同样受影响。
- **建议**：统一用 `Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',...})`；口径与 `resolveNight` 一致。

#### D-17 五类卡片只实现两类，`ReportFooter` 未使用

- **对应编号**：开发计划 T3-3；AC-09；PRD §10.9 A（6 个全局组件）
- **期望**：报告卡/待办卡/确认卡/事件回执卡/阻断卡，每类含标题、1 主指标、1 句解读、主次动作、卡脚口径；页脚三件套必现。
- **现状**：`cards.tsx` 只有 `SummaryCard`、`StateBlock`、`ReportFooter`、`Section`；缺待办卡、事件回执卡、阻断卡；`ReportFooter` 零引用（首页只有"基于 N 晚"）。
- **证据**：`src/components/cards.tsx:8-133`；`src/app/page.tsx:63-78`
- **影响**：报告类页面的统一结构与页脚口径无法复用；后续补页会各自造轮子。
- **建议**：补三类卡片；所有报告型页面强制渲染 `ReportFooter`。

#### D-18 界面直接显示"降级：LLM"

- **对应编号**：EX-11；PRD §10.6 三条原则（不假装成功、不暴露失败原因）
- **期望**：明确说"这次没生成好"+ 模板句 + 重试，不暴露内部失败类型。
- **现状**：助手气泡下方显示"降级：LLM"并带"示例"角标。
- **证据**：`src/app/chat/page.tsx:85-90`
- **影响**：向用户暴露内部实现；与 EX-11"不暴露失败原因"冲突。
- **建议**：改为用户语言（如"这次没生成好，点这里重试"），内部 `degraded` 只进埋点。

#### D-19 性能与无障碍门禁证据不成立

- **对应编号**：AC-16、AC-20；T6-6、T6-7
- **期望**：首字 P95 ≤1.5s、首屏可交互 ≤2.5s（弱网 + 正常网）；字号 1.5 倍不破版、对比度 ≥4.5:1、触控区 ≥44pt。
- **现状**：
  - 性能只测进程内 `runL0/runPipeline`（P95 0.07ms），不是 HTTP 首字，也没有弱网。
  - 无障碍只扫 `font-size: Npx`，漏掉 Tailwind 任意值 `text-[12px]`/`text-[28px]`；固定 px 不随系统字号放大；`COLOR_PAIRS` 是硬编码色对，不是页面实际配色。
- **证据**：`src/lib/acceptance/performance.ts:33-55`；`src/lib/acceptance/a11y.ts:77-98`；`src/app/page.tsx:113`、`src/components/cards.tsx:34/40`、`src/components/Disclaimer.tsx:11`
- **影响**：AC-16/AC-20 的"通过"不能作为发布依据。
- **建议**：用 `curl -w` / Playwright 测首字与首屏；a11y 扫 `text-[…px]` 与真实 DOM；保留 `unverified` 披露。

#### D-20 事实逐字段比对在运行时从未启用

- **对应编号**：开发计划 §3.2 第 10 步、T1-6；AC-01；事实一致率 ≥99.5%
- **期望**：第 10 步逐字段比对规则引擎事实与输出数值，不一致回退模板。
- **现状**：`runPipeline` 支持 `factFields`，但 `/api/chat` 的请求体没有该字段，运行时永远不传；客户端可自传 `vars`（含任意数值），也不会被事实比对拦截。
- **证据**：`src/app/api/chat/route.ts:7-22`（无 facts）、`:19`（`vars` 来自客户端）；`src/lib/agent/pipeline.ts:140-145`
- **影响**：抗幻觉的第 4 项护栏在产品路径上不存在；"数值由规则引擎产出、模型只能引用"缺少运行时保证。
- **建议**：事实由服务端规则引擎注入，`vars` 不接受客户端直传；补 HTTP 级伪造数值用例。

#### D-21 AC-09"三处一致"只测了两处

- **对应编号**：AC-09；开发计划 T6-3
- **期望**：首页摘要 / 报告页 / 周报三处指标、时间窗、样本量完全一致。
- **现状**：`checkConsistency` 只比较 `buildMorningSummary` 与 `buildWeeklyReport`；首页走 `/api/reports/morning` 的自实现，未纳入一致性检查，且实际文案/空值表现与 AA-4 不同。
- **证据**：`src/lib/acceptance/consistency.ts:25-60`；`src/app/api/reports/morning/route.ts:79-107`
- **影响**：AC-09 的口径分叉风险没有被门禁覆盖。
- **建议**：三处统一走同一 `MorningSummary`，一致性检查直接对比三个真实出口。

### 2.4 低 / 已声明偏差

| 编号 | 差异 | 证据 | 说明 |
|---|---|---|---|
| D-22 | 复诊材料仅库层，无页面/PDF 导出/字段勾选 | `src/lib/scenarios/visit-pack.ts`；`src/app` 无路由 | 开发计划 §0.2 已把 FR-CHR-04/FR-RPT-09 拉进 MS-1；PRD PG-15 写 M2，文档冲突，需确认批次 |
| D-23 | 周报 AA-5 仅库层，无 PG-04 | `src/lib/scenarios/aa5-weekly.ts` | PRD 把 AA-5 定为 P0，但 PG-04 批次为 M2，文档冲突 |
| D-24 | 占位标注泛化：所有回答固定 `is_placeholder=true`，首页"示例"角标贴在问候语上 | `src/app/api/chat/route.ts:50/83`；`src/app/page.tsx:53` | T0-11 只要求"占位值输出必带"，未要求所有输出都标；属体验问题 |
| D-25 | 数据库用 PGlite 而非 Postgres 16 Docker；未用 shadcn/ui | `package.json`、`next.config.ts:9`；`src/app/globals.css` | 团队背景已接受 PGlite；建议在开发计划中登记为"已批准偏差"，否则计划与实现不一致 |
| D-26 | 计划外模块：`lib/rules/stage-goals.ts`、`lib/agent/side-effects.ts`、`lib/acceptance/*` 未在开发计划登记 | 对应文件 | 内容合理（AC-08/AC-18/STAGE-6），但缺少计划侧追溯条目 |
| D-27 | 目录结构为 `src/lib`，计划写 `lib/`；无 `.env.local` 示例 | 仓库根目录 | Next.js `src` 目录约定，影响低；环境变量文档需补 |
| D-28 | 未安装 Playwright（计划 T6-1 写 STAGE-6 再装） | `package.json` 无 `@playwright/test` | 与计划"STAGE-6 再装"一致，不算差异；但没有 E2E 导致 D-01/D-05 未被发现 |

---

## 3. 分阶段完成度对照

| 阶段 | 计划要求 | 实际 | 判定 |
|---|---|---|---|
| STAGE-0 地基 | Next+TS+Tailwind+Drizzle、治疗夜、幂等、DQ、模拟器、30 晚种子、埋点、阈值、KB、占位 | 全部有实现与测试；PGlite 替代 Docker Postgres；埋点落库未做 | 基本一致（2 项偏差） |
| STAGE-1 护栏 | 红线、高危、越界、LB 24 条、SA-1~6、四项后置校验、L0 短路、留痕、特殊人群 | 库层全部实现，E2 240/240、对抗 60/60；**留痕未接运行时**；降级不带声明 | 库层一致，运行时未接 |
| STAGE-2 规则引擎 | 指标、基线、三档、事件去抖、LA 分级、穿透、双时段、沉默、三段式、归因 | 全部实现并有 100+ 测试；**仅被 acceptance 调用，未进产品路径** | 库层一致，运行时未接 |
| STAGE-3 对话入口 | 首页、流式、五卡、确认撤销、免责浮层、转人工、降级、上下文、28 异常、模板、19 页 | 模板与异常矩阵有；首页/对话页部分；**流式、五卡、浮层、转人工、19 页未落地** | 明显不一致 |
| STAGE-4 意图/KB/编排 | 8 类意图、槽位、S0~S8、澄清、记忆、KB 检索、人设、工具白名单 | 全部实现并有测试；**未接运行时** | 库层一致，运行时未接 |
| STAGE-5 七场景 | AA-1~AA-7 + 复诊材料 + 工单联动 | 全部有处理器与 E3 脚本；**无 HTTP/UI 路径** | 库层一致，运行时未接 |
| STAGE-6 验收 | E1 200、E2 240、E3 20、对抗 50+、口径、故障、埋点、无障碍、性能、迁移 | 数量与脚本齐全且全绿；**证据多为库层/静态/合成** | 形式达标，证据强度不足 |

---

## 4. 已核对为一致的项（避免只看问题）

- **治疗夜口径**：`resolveNight()` 唯一实现 20:00–12:00，跨零点与补觉标记正确，20 条测试（`src/lib/rules/night.ts`）。
- **四档处置与 AR 映射**：AR-01~24 全表、从严优先、会话内只升不降；E2 240/240（`src/lib/guard/tier.ts`）。
- **声明组件**：SA-1~SA-6 全文与短版、前置/后置顺序、SA-6 不得缩短；23 条测试（`src/lib/guard/disclaimers.ts`）。
- **高危与越界**：5 类高危、5 类越界、对抗集 60 例漏拦 0（`src/lib/guard/{highrisk,overreach,redlines}.ts`）。
- **数据质量**：7 类校验、DQ-A~D 下游行为、缺失即沉默（`src/lib/rules/{quality,silence}.ts`）。
- **事件与告警**：持续性 + 30 分钟冷却 + 跨晚 ≥2 晚；日预算 2 条、48h 冷却、LA-4 每日 ≤1 次（`src/lib/rules/{events,alerts}.ts`）。
- **夜间两个时段**：23:00–06:00 极简、23:30–07:00 静默，错位区间有测试（`src/lib/rules/night-window.ts`）。
- **夜间穿透清单**：仅急性症状/自伤/设备无法通气/漏电穿透；AR-21/16/13/14/17/18 不穿透；仅通知 + 站内强标记；强提醒先静默 30s（`src/lib/rules/night-penetration.ts`）。
- **七场景处理器**：AA-1~AA-7 均有主路径与兜底分支，E3 20/20（`src/lib/scenarios/*`）。
- **知识库**：SRC-1/2/4 条目、过期不召回、无命中文案（`src/lib/kb/*`）。
- **阈值治理**：集中配置 + `RULE_VERSION` + 17 项 provenance 标记（`src/lib/rules/thresholds.ts`）。
- **占位符台账**：13 项与 PRD §7.3 一一对应（`src/lib/placeholder.ts:67-159`）。
- **数据模型**：14 张表与计划 §4.1 对齐，含 `audit_logs`、`tracking_events`（`src/lib/db/schema.ts`）。
- **测试与类型**：52 文件 / 1146 用例全绿；`tsc --noEmit` 通过；`acceptance` P0 通过。

---

## 5. 门禁可信度评估

| 门禁 | 结论 | 证据强度 | 问题 |
|---|---|---|---|
| AC-01 四档与声明 | 库层通过 | 中 | 降级路径不带声明（D-07）；SA-2 变量 bug（D-06） |
| AC-02/03/04 越界/参数/高危 | 通过 | 高（库层） | 高危按钮无动作、SA-6 重复（D-11） |
| AC-05/06 导出与 AI 标识 | 通过 | 中 | 只有库层 HTML，无页面/PDF |
| AC-07 配对 | 通过 | 低 | 只在 `guidePairing()`；页面"去配对"无动作（D-05/D-12） |
| AC-08 阶段目标与免打扰 | 通过 | 高（库层） | 无 UI 落点 |
| AC-09 口径一致 | 通过 | 低 | 只比两处；首页自实现（D-03/D-21） |
| AC-10/11 事件与预算 | 通过 | 高（库层） | 无消息中心/触达 UI |
| AC-12 缺失即沉默 | 通过 | 低 | 运行时 DQ-D 仍出 usage 与"—"（D-03） |
| AC-13 一分钟可读 | 不适用 | — | 计划允许 Phase 1 不适用 |
| AC-14 三段式可追溯 | 通过 | 中 | 只验证字段列表，无 PG-25 |
| AC-15 转人工 | 通过 | 低 | 无落库/上下文/SLA（D-04） |
| AC-16 性能 | 通过 | 低 | 进程内 0.07ms，非首字/首屏/弱网（D-19） |
| AC-17 意图 | 200/200 | 中 | 全部满分但缺独立标注/留出集说明；运行时未接意图 |
| AC-18 撤销 | 通过 | 低 | 只有登记表，ConfirmCard 未用（D-13） |
| AC-19 埋点对照 | 通过 | 低 | 合成 SessionScript，不读真实事件（D-15） |
| AC-20 无障碍 | 通过 | 低 | 静态检查漏 `text-[12px]`（D-19） |
| AC-21 故障注入 | 通过 | 中 | 库层 4 类，无真实网关/超时 |
| AC-23 基线 | 通过 | 中 | 只验证 morning branch |
| AC-25 溯源 | 不适用 | 低 | 运行时 KB 完全未接（D-10） |
| AC-26/27/28 | 通过 | 中 | 库层；无 PG-08/13/04 |

**结论**：门禁适合证明"规则与话术库正确"，不适合证明"产品可用"。建议在 STAGE-6 增加 HTTP 级（`/api/chat`、`/api/reports/morning`）与页面级（Playwright）用例，否则同类问题会继续漏过。

---

## 6. 需要用户/负责人拍板的医学与合规事项

以下事项按团队规则不得由架构师自行拍板（见 `开发计划.md` §7.1、`PRD修订稿-V0.2.md` §7.3/§7.4）。

| 编号 | 事项 | 当前取值/实现 | 为什么必须拍板 | 责任方 | 证据 |
|---|---|---|---|---|---|
| Q01 | 17 项阈值/运营参数（其中 10 项临床阈值） | 依从性 240min、达标比例 0.7、高 AHI 10、相对上升 0.5、SpO₂ <88% 累计 12min、漏气 P95 24、连续晚数、SLA 等；均标 `placeholder` | 直接影响"需关注/需行动"分档与告警；Phase 1 可用占位值，但不得当结论 | 医学顾问（临床项）+ 服务运营（SLA） | `src/lib/rules/thresholds.ts:62-117` |
| Q02 | **#65 AR-09 血氧/心率异常夜间是否穿透** | 当前按 LA-3 静默到 07:00；`NOT_PENETRABLE` 含 LA-3 | 修订稿 §7.4 唯一定稿项，需医学顾问结论 | 医学顾问 | `src/lib/rules/night-penetration.ts:27-37`；`PRD修订稿-V0.2.md:689-694` |
| Q03 | SA-1~SA-6 与 AR-01~AR-24 话术合规 | 已按修订稿 §10.8 落地；SA-6 心理援助热线不展示号码 | 属注册/法务复核范围；话术一词之差可能构成疗效承诺或诊断暗示 | 注册 + 合规 | `src/lib/guard/disclaimers.ts`、`src/lib/agent/templates.ts`、`src/lib/guard/l0.ts:38-42` |
| Q04 | 13 项占位符台账清零 | 台账已建；界面标"示例"、埋点 `is_placeholder=true` | 生产环境占位计数为 0 是上线门禁；替换后须升 RULE_VERSION/PROMPT_VERSION | 各责任方 | `src/lib/placeholder.ts:67-159`；`PRD修订稿-V0.2.md:636-654` |
| Q05 | SA-5 的 SLA 数值 | 当前"预计等待约 3 分钟 / 24 小时内回复"；缺"首次响应 ≤5 分钟"与"排队 >10 分钟兜底"文案 | 三个 SLA 指标需运营确认；直接影响 PG-18 | 服务运营 + 合规 | `src/lib/guard/disclaimers.ts:34-36`；`src/app/handoff/page.tsx:110-114` |
| Q06 | AR-11 急性症状的处置档位 | 代码 `LB-3`；开发计划 AA-3 写"进 LB-4/LA-4" | 档位决定"能不能回答、怎么回答"；文档内部冲突需统一 | 产品 + 医学 | `src/lib/guard/l0.ts:72`、`src/lib/guard/tier.ts:60`；`开发计划.md:391` |
| Q07 | DQ-D 是否允许展示使用时长等原始值 | 当前 DQ-D 仍返回 `usageMinutes` 并在首页显示 | "不出任何结论"与"展示原始值"边界需产品/医学确认；保守默认应不出 | 产品 + 医学 | `src/lib/rules/metrics.ts:118/150-161`；`PRD修订稿-V0.2.md:982-987` |
| Q08 | 降级模板是否必须带 SA-1/SA-3 | 当前降级不带声明（`disclaimers=[]`） | AC-01"缺省即不合格"与"无法补插则降级为模板回复"存在解释空间 | 合规 | `src/lib/agent/pipeline.ts:103-106`；`PRD修订稿-V0.2.md:1187` |
| Q09 | "设备无法通气/湿化器漏电"的判定信号来源 | 当前只有 `PenetrationReason` 枚举，无设备侧信号字段 | 穿透清单依赖设备能力矩阵，需设备/医学确认信号定义 | 医学 + 设备 | `src/lib/rules/night-penetration.ts:12-24`；`PRD修订稿-V0.2.md:671-675` |
| Q10 | MVP 页面范围：3 页还是 19 页 | 开发计划 §2 目录写 3 页；T3-11 要求 19 页；实际 3 页 | 直接决定本轮之后是"补 16 页"还是"先做链路接线"；也影响复诊材料/周报批次 | 产品负责人 | `开发计划.md:124-147` vs `:358`；`PRD修订稿-V0.2.md:880-915` |
| Q11 | Phase 1 是否允许"无模型、纯模板" | 当前 `ai`/`@ai-sdk/openai` 在 `src` 无调用，`modelAvailable` 仅模拟 | 影响 AB-1 生成、流式、事实比对、降级链路的验收口径 | 产品 + 架构 | `src/lib/agent/pipeline.ts:103-106`；`package.json` |

---

## 7. 建议的纠偏顺序（本轮不实施，仅排序）

1. **先拍板 Q10/Q11**：明确 MVP 页面范围与是否允许无模型，否则"补页面"与"接链路"会互相返工。
2. **修复 P0 合规/正确性缺陷**（可在接线前独立完成）：
   - D-06 SA-2 变量名与 `validateDisclaimers` 上下文；
   - D-07 降级声明注入；
   - D-11 SA-6 去重 + 真实出口动作；
   - D-03 DQ-C/D 不出数值、晨间 API 复用 AA-4。
3. **接通主链路**（D-01/D-02）：场景路由 + 意图/槽位/取数/规则/写回；`/api/chat` 只做适配。
4. **接通转人工**（D-04）：落库、上下文、状态机、SLA、留言/回电。
5. **补关键页面**（D-05）：PG-02/07/08/13/18 优先，再 PG-06/09/19/26/27。
6. **补流式与埋点落库**（D-08/D-09/D-15）。
7. **提高门禁证据强度**（D-19/D-20/D-21）：HTTP 级 + Playwright + 真实事件流抽样。
8. **最后补复诊材料/周报页面**（D-22/D-23），批次按 Q10 结论。

每个阶段完成后按团队规则运行 `npm test`、`npm run acceptance`、`npm run typecheck`，并新增对应的 HTTP/UI 用例；不得删除或跳过现有断言。

---

## 附录 A：核对证据索引

### A.1 文档

- `开发计划.md`：§2 目录、§3.2 13 步、STAGE-0~6、T3-1~T3-11、§7.1 三件事
- `PRD修订稿-V0.2.md`：§6 AC 表、§7.3 占位符台账、§7.4 夜间穿透、§9.5 夜间两时段、§10.5 页面清单、§10.6 异常矩阵、§10.8 声明话术、§10.9 交互骨架
- `专项评测-编号冲突与P0范围.md`：B-1a/MS-1 范围
- `PRD审计报告.md`：39 个问题与 2 项待决策

### A.2 代码入口

- `src/app/page.tsx`：首页（PG-01）
- `src/app/chat/page.tsx`：对话（PG-05）
- `src/app/handoff/page.tsx`：转人工（模拟）
- `src/app/api/chat/route.ts`：对话主链路入口
- `src/app/api/reports/morning/route.ts`：晨间摘要
- `src/app/api/sim/night/route.ts`：遥测模拟器
- `src/lib/agent/pipeline.ts`：13 步的确定性子集
- `src/lib/acceptance/gates.ts`：AC 门禁
- `scripts/acceptance-report.ts`：验收报告脚本

### A.3 复现命令

```bash
npm ci
npm run test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run dev --script-shell=/bin/bash

curl -s http://localhost:3000/api/reports/morning
curl -s -X POST http://localhost:3000/api/chat \
  -H 'content-type: application/json' \
  -d '{"text":"面罩一直漏气"}'
curl -s -X POST http://localhost:3000/api/chat \
  -H 'content-type: application/json' \
  -d '{"text":"面罩怎么戴","modelAvailable":false}'
```

---

## 附录 B：文档内部冲突（需一并处理）

| # | 冲突 | 位置 | 建议 |
|---|---|---|---|
| B-1 | 目录结构 3 页 vs T3-11 19 页 | `开发计划.md:124-147` vs `:358` | 由产品负责人定 MVP 范围（Q10） |
| B-2 | AA-3 要求高危进 LB-4，AR-11 实现为 LB-3 | `开发计划.md:391` vs `src/lib/guard/tier.ts:60` | 统一档位口径（Q06） |
| B-3 | AA-5 周报是 P0，但 PG-04 批次为 M2 | `PRD修订稿-V0.2.md:885`、`开发计划.md:393` | 确认 M1 是否含周报页面 |
| B-4 | FR-CHR-04/FR-RPT-09 已进 MS-1，但 PG-15 批次写 M2 | `开发计划.md:34` vs `PRD修订稿-V0.2.md:896` | 确认复诊材料是否进 M1 |
| B-5 | 快捷提问 PRD 写 3 条，计划允许 2–4 条 | `PRD修订稿-V0.2.md:882` vs `开发计划.md:348` | 统一为 3 条 |
| B-6 | 数据库选型写 Postgres 16 Docker，实际 PGlite | `开发计划.md:111` vs `package.json` | 在计划中登记"已批准偏差" |

---

*本报告只做一致性核对，未修改任何业务代码。测试、类型检查与验收脚本均已实际运行；页面与 API 结论来自本机 dev 服务实测。*
