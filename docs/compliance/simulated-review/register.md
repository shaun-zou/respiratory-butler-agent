# 模拟审核登记表（Register）

> **模拟审核，不冒充真实批准。** 本表所有评审人、日期与结论均为作品集仿真角色，不代表真实医学、注册或法务意见。
> 流程与状态定义见 [README.md](README.md)；单次签字模板见 [signoff-template.md](signoff-template.md)。

| 项目 | 内容 |
|---|---|
| 登记表版本 | v1.3 |
| 建立日期 | 2026-12-17 |
| 适用 PRD | V1.3.5（M1 最小可关闭集：AC-13 仿真证据、AC-26～28 归 M1、AC-31 T-3、AC-02 漏拦 0） |
| 适用代码基线 | main `6f54ac9`（2026-12-20，feat/m1-pb3 已合入）；`RULE_VERSION` 以 `src/lib/rules/thresholds.ts` 的 `defaultRegistry` 为准（当前 `v2`） |
| 维护人 | 产品审校（P-01） |

---

## 0. 汇总

| 指标 | 数量 |
|---|---|
| 登记条目总数 | 29 |
| 模拟审核通过 | 12 |
| 模拟审核通过（有条件） | 15 |
| 待补 | 2 |
| 已驳回 | 0 |
| 已失效 | 0 |

| 分类 | 条目 ID | 数量 |
|---|---|---|
| 占位阈值 | SIM-THR-01 ~ SIM-THR-17 | 17 |
| SA/AR 话术与声明 | SIM-COPY-01 ~ SIM-COPY-04 | 4 |
| 知识源（SRC-3 科普） | SIM-KB-01 | 1 |
| 复诊材料版式 | SIM-DOC-01 | 1 |
| PB-3 空态与首次打开分流（PG-01） | SIM-UX-01 | 1 |
| 示例数据自洽性与仿真度 | SIM-DATA-01 | 1 |
| PB-3 未就诊分支文案 | SIM-COPY-05 | 1 |
| AR-25/AR-26 购买前提与就医建议 | SIM-COPY-06 | 1 |
| M0 收口包（13 项占位符 / 17 项阈值 / AR-09 汇编） | SIM-M0-01 | 1 |
| M1 五方会签（仿真口径 + 3 条外部例外） | SIM-M1-01 | 1 |

状态说明：`模拟审核通过` = 可作为 PC-1 继续开发依据；`模拟审核通过（有条件）` = 可继续，但必须满足结论中的条件；`待补` = 不得作为依据，需补齐后重审。

---

## 1. 占位阈值（17 项）

> 来源：`src/lib/rules/thresholds.ts` 的 `THRESHOLD_PROVENANCE` 中 17 个 `placeholder` 字段（L94-L119）。
> 统一说明：以下取值均为**示例值**，可用于本机仿真与演示，不得对外承诺，不得作为临床结论。真实产品需按 README §7 R-01 逐项由医学负责人签字。

| ID | 内容（字段 = 当前值） | 依据 | 模拟医学评审人 | 模拟合规评审人 | 日期 | 结论 | 证据 | 状态 | 真实产品替换项 |
|---|---|---|---|---|---|---|---|---|---|
| SIM-THR-01 | `adherenceMinMinutes = 240`（每晚 ≥4 小时计达标） | 睡眠医学与 CMS 常用依从性工作口径；PRD FD-31「usage_minutes ≥ 240」；`开发计划.md` §7.1 待审定 | M-01 | C-01 | 2026-12-16 | 通过：4 小时是依从性统计口径，不是疗效阈值；文案不得写成「达标即治疗有效」 | `src/lib/rules/thresholds.ts#L63,L95`；`tests/rules/metrics.test.ts` | 模拟审核通过 | 真实医学负责人确认 4h 口径；保留来源文献与生效日期 |
| SIM-THR-02 | `adherenceMinRatio = 0.7`（统计周期内 70% 夜晚达标） | 依从性工作口径；PRD FD-35「达标晚数 ÷ 有数据晚数」 | M-01 | C-01 | 2026-12-16 | 通过：分母不含无数据日，避免把「没数据」算成「不达标」 | `thresholds.ts#L64,L96`；`tests/rules/metrics.test.ts` | 模拟审核通过 | 真实医学/数据团队确认 70% 与分母口径 |
| SIM-THR-03 | `shortNightCount7d = 3`（近 7 天 ≥3 晚不足 4h 触发） | PRD FR-MON-07 / AR-07 短夜提醒 | M-01 | C-01 | 2026-12-16 | 通过：只触发关怀与复诊建议，不输出严重程度 | `thresholds.ts#L65,L97`；`tests/rules/alerts.test.ts` | 模拟审核通过 | 真实医学负责人确认触发频次与打扰上限 |
| SIM-THR-04 | `highAhiConsecutiveNights = 3`（连续 3 晚高 AHI） | PRD FR-MON-02 / AR-08 持续高 AHI | M-01 | C-01 | 2026-12-16 | 通过：连续 3 晚才升级，单夜波动不结论 | `thresholds.ts#L66,L98`；`tests/rules/events.test.ts` | 模拟审核通过 | 真实医学负责人确认连续晚数 |
| SIM-THR-05 | `highAhiAbsolute = 10`（AHI ≥10 次/小时为关注线） | PRD「不设临床分度」；仅作高于治疗目标的提示 | M-01 | C-01 | 2026-12-16 | 通过：只提示「可能治疗不充分」，不写「中度/重度」 | `thresholds.ts#L67,L99`；`tests/rules/grade.test.ts` | 模拟审核通过 | 真实医学负责人确认 10 次/小时是否作为关注线；禁止用于分度 |
| SIM-THR-06 | `highAhiRelativeRise = 0.5`（较个人基线上升 ≥50%） | PRD FR-MON-13 个体基线 | M-01 | C-01 | 2026-12-16 | 通过：相对基线比绝对值更能减少个体差异误报 | `thresholds.ts#L68,L100`；`tests/rules/baseline.test.ts` | 模拟审核通过 | 真实医学/算法确认基线窗口与 50% |
| SIM-THR-07 | `spo2LowThreshold = 88`（血氧 <88% 为低） | PRD AR-09；修订稿 #65 待医学确认 | M-01 | C-01 | 2026-12-16 | **待补**：88% 为示例值，#65 未决；M1 按 LA-3 静默、次日触达，不夜间穿透 | `thresholds.ts#L69-L72,L101`；`tests/rules/night-penetration.test.ts` | 待补 | 医学负责人确认阈值与夜间是否穿透；同步 SA-1 送审 |
| SIM-THR-08 | `spo2LowMinutes = 12`（累计低氧 ≥12 分钟） | 同上；AR-09 话术变量 `{{spo2_minutes}}` | M-01 | C-01 | 2026-12-16 | **待补**：12 分钟为示例值；需与 #65 一并确认 | `thresholds.ts#L71-L72,L102`；`tests/agent/ar-templates-postcheck.test.ts` | 待补 | 医学负责人确认累计分钟与统计窗口 |
| SIM-THR-09 | `leakP95Watch = 24`（漏气 P95 ≥24 L/min 关注） | PRD FR-MON-03；设备厂商漏气口径待确认 | M-01 | C-01 | 2026-12-16 | 通过（示例）：仅提示面罩/管路排查，不调参数 | `thresholds.ts#L73,L103`；`tests/rules/metrics.test.ts` | 模拟审核通过 | 按真实机型/厂商口径替换，并注明机型适用范围 |
| SIM-THR-10 | `leakConsecutiveNights = 2`（连续 2 晚漏气关注） | PRD FR-MON-03 / AR-07 | M-01 | C-01 | 2026-12-16 | 通过：连续 2 晚才提示，避免单夜误报 | `thresholds.ts#L74,L104`；`tests/rules/alerts.test.ts` | 模拟审核通过 | 真实医学/设备团队确认连续晚数 |
| SIM-THR-11 | `queueFallbackMinutes = 10`（排队 >10 分钟兜底） | PRD SA-5 / FR-CHAT-07；服务运营占位 | — | C-01 | 2026-12-17 | 通过（有条件）：10 分钟为占位，界面必须标「示例」，不得承诺真实等待 | `thresholds.ts#L81,L111`；`tests/handoff/service-window.test.ts` | 模拟审核通过（有条件） | 服务运营给出真实 SLA 与兜底阈值 |
| SIM-THR-12 | `firstResponseUrgentMinutes = 5`（紧急/高优首次响应） | PRD 转人工 SLA 三指标；服务运营占位 | — | C-01 | 2026-12-17 | 通过（有条件）：仅内部目标，不向用户承诺 | `thresholds.ts#L82,L112`；`tests/handoff/linkage.test.ts` | 模拟审核通过（有条件） | 服务运营确认排班与真实响应目标 |
| SIM-THR-13 | `firstResponseNormalMinutes = 10`（常规首次响应） | 同上 | — | C-01 | 2026-12-17 | 通过（有条件）：同上 | `thresholds.ts#L83,L113`；`tests/handoff/linkage.test.ts` | 模拟审核通过（有条件） | 服务运营确认 |
| SIM-THR-14 | `queueEscalateMinutes = 30`（排队 30 分钟升级） | PRD 转人工超时升级 | — | C-01 | 2026-12-17 | 通过（有条件）：升级路径必须可执行，否则不得展示等待承诺 | `thresholds.ts#L84,L114`；`tests/handoff/ticket.test.ts` | 模拟审核通过（有条件） | 服务运营确认升级链路与责任人 |
| SIM-THR-15 | `agentSilentMinutes = 15`（坐席 15 分钟无响应回退） | PRD 人机接力回退 | — | C-01 | 2026-12-17 | 通过（有条件）：回退必须回到可自助状态 | `thresholds.ts#L85,L115`；`tests/handoff/linkage.test.ts` | 模拟审核通过（有条件） | 服务运营确认回退规则 |
| SIM-THR-16 | `urgentNoPickupSeconds = 30`（紧急工单 30 秒未接起告警） | PRD LA-4 / 紧急工单 | M-01 | C-01 | 2026-12-17 | 通过：只做内部告警，不改变对用户的急救指引 | `thresholds.ts#L86,L116`；`tests/handoff/ticket.test.ts` | 模拟审核通过 | 服务运营确认告警接收人与升级顺序 |
| SIM-THR-17 | `ticketMergeDays = 7`（7 天内重复转人工合并） | PRD FR-CHAT-07；避免重复工单 | — | C-01 | 2026-12-17 | 通过：合并不得丢失用户新事实；用户拒绝后不触达 | `thresholds.ts#L87,L118`；`tests/handoff/store.test.ts` | 模拟审核通过 | 服务运营确认合并窗口与例外 |

> 说明：`SIM-THR-11~15` 属服务运营口径，模拟医学评审人为「—」，不代表跳过医学；涉及 AR-09/SA-6 的部分另见 SIM-COPY-03。

---

## 2. SA / AR 话术与声明

| ID | 内容 | 依据 | 模拟医学评审人 | 模拟合规评审人 | 日期 | 结论 | 证据 | 状态 | 真实产品替换项 |
|---|---|---|---|---|---|---|---|---|---|
| SIM-COPY-01 | SA-1~SA-6 声明全文、短版与出现时机（身份、数据口径、就医提示、拒答、转人工、紧急） | PRD 附录 A；`开发计划.md` §7.1 第 2/15 项 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①SA-1 独立成行不折叠；②SA-6 置顶且不得缩短；③夜间短版不得省掉「不做诊断」；④禁止出现「治愈/确诊/按此调参」 | `src/lib/guard/disclaimers.ts#L31-L67`；`tests/guard/disclaimers.test.ts`；`tests/guard/postcheck.test.ts` | 模拟审核通过（有条件） | 注册 + 法务逐条签字；替换「健康管理助手」称谓前重新评审 |
| SIM-COPY-02 | AR-01~AR-08、AR-10~AR-23 话术、强制声明、出口与禁用词（不含 AR-09/AR-24） | PRD 附录 C；四档 LB-1~LB-4 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①单条 ≤3 句；②不含压力/模式/EPAP/IPAP 数值；③拒答必给两条正规路径；④禁用词 0 漏拦 | `src/lib/agent/templates.ts#L71-L235`；`src/lib/guard/tier.ts#L40-L80`；`tests/agent/ar-templates-postcheck.test.ts`；`tests/guard/redlines.test.ts` | 模拟审核通过（有条件） | 注册/法务全文复核；真实医生抽听 24 条话术 |
| SIM-COPY-03 | AR-09 血氧/心率异常话术与夜间穿透策略 | PRD V1.3.4 AR-09；修订稿 §7.4；`docs/m0-closeout/03-ar-09-night-penetration.md` | M-01 | C-01 | 2026-12-20（复评） | 通过：M0 定稿维持**不穿透**——夜间按 LA-3 静默、只落库，次日摘要置顶 + 就医指引；话术只写「建议尽快到呼吸科就诊」，不写分度、不诊断；伴急性症状时走既有 `ACUTE_SYMPTOM` 穿透并强制 SA-6。若医学改判穿透，按 `03-ar-09-night-penetration.md` §4 补齐 SA-1 授权、每日上限与优先级后重评 | `docs/m0-closeout/03-ar-09-night-penetration.md`；`src/lib/rules/night-penetration.ts#L19-L38`；`src/lib/agent/templates.ts#L129-L137`；`tests/ui/decisions-m1.test.ts#L179-L182` | 模拟审核通过 | 医学负责人对 #65 出正式结论；`spo2LowThreshold=88`、`spo2LowMinutes=12` 仍待确认（SIM-THR-07/08）；若穿透需补授权与穿透清单 |
| SIM-COPY-04 | AR-24 话术与出口 + PB-3 无设备入口文案（PG-01 空态、快捷提问「打鼾/憋醒要不要就医」） | PRD V1.3.1 AR-24、PG-01、PG-05、PG-17、FR-CHAT-03、AC-32 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①M1 不自评，话术给出三条复诊问题并注明完整自评在 M2；②出口为先聊聊（PB-3 对话）/ 预约咨询（/handoff），可回首页、不强制回 PG-01，0 死链；③未绑定不显示「昨夜未使用」；④不做机型推销 | 本次 PRD 修订 §AR-24/PG-01/FR-CHAT-03；AC-32；**当前代码仍为旧话术**：`templates.ts#L236-L242`、`src/app/page.tsx#L83,L149-L155` | 模拟审核通过（有条件） | 代码按 PRD 纠偏后再复评；真实产品需注册确认「风险自评」宣称 |
| SIM-KB-01 | SRC-3 健康科普来源与表述边界（睡眠卫生、体位、饮酒与镇静药物、体重、鼻塞与过敏的一般关联） | PRD 知识源分级 SRC-3；Q-KB-02 来源清单待补 | M-02 | C-01 | 2026-12-17 | 通过（有条件）：①仅一般性表述，LB-1；②不得含疗效承诺与个体化判断；③来源限指南/教材/院内教育材料；④双审核 + 到期复审 | `src/lib/kb/entries.ts#L1-L6`；PRD「知识库与生成策略」SRC-3 行；`tests/kb/entries.test.ts` | 模拟审核通过（有条件） | 建真实来源白名单（Q-KB-02）与复审周期（Q-KB-03） |
| SIM-DOC-01 | 复诊材料版式：A4 / 16mm 页边距 / 正文 9pt / 黑白可读 / 目标 1–2 页 / 身份默认脱敏 | PRD FR-RPT-09、PG-15、AC-31；`docs/口径裁决-M1.md` Q6 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①9pt 为下限，不降字号压页数；②超 2 页先压缩文字与事件条数，不删用户勾选字段；③「1–2 页」仍标「示例」；④不得默认显示全名 | `src/lib/scenarios/visit-pack.ts#L18-L23`；`src/app/globals.css` 打印样式；`tests/reports/visit-export.test.ts` | 模拟审核通过（有条件） | 门诊可用性验证（R-07）；真实打印纸张与字体复核 |
| SIM-UX-01 | PG-01 首次打开分流与无设备空态：①首次打开无绑定单屏「你已经有呼吸机了吗？」→「有，去配对」PG-07 /「没有，先了解」PB-3；②选择持久化：演示 cookie、生产 users.cohort + 设备绑定，再次打开不重复问；③有绑定按购买/绑定日期分 PB-1（<90 天）/ PB-2（≥90 天），无日期默认 PB-2；④PB-3 隐藏「今夜待办」；⑤未绑定不显示「昨夜未使用」，给「没有设备？」入口 | PRD V1.3.1 PG-01/PG-07、FR-CHAT-01/03、AC-32、AC-33 | M-02 | C-01 | 2026-12-17 | 通过（有条件）：①首次打开先分流，不直接显示设备数据；②选择可持久化，再次打开不重复询问；③PB-1/PB-2 按日期分档，无日期默认 PB-2；④PB-3 隐藏「今夜待办」且不推销；⑤未绑定不出现「昨夜未使用」 | PRD PG-01/PG-07、AC-33；**当前代码未实现分流与持久化**：`src/app/page.tsx#L83,L149-L155`、`src/lib/agent/exceptions.ts#L60-L75` | 模拟审核通过（有条件） | 实现首次打开分流与 cohort 持久化后按 AC-33/AC-32 验收；真实产品做 PB-3 用户测试 |
| SIM-COPY-06 | AR-25 家用呼吸机购买与治疗前提 + AR-26 打鼾伴日间嗜睡就医建议：话术全文、强制声明 SA-3、出口与禁用词（均 LB-1；AR-25 采用 2026-12-19 负责人定稿措辞） | PRD V1.3.3 T71/T80 与表后注释；FR-CHAT-03、PG-17；负责人拍板（AR 表扩至 26 条、AR-25 定稿） | M-01 | C-01 | 2026-12-19（复评） | 通过：①两条均为 LB-1 + SA-3，只做一般健康信息与就医路径，不判断个体是否需要治疗；②AR-25 用「不建议自行购买 + 是否需要使用与压力由医生判断」，不出现绝对化购买禁令与购买指令；③AR-26 用「可能需睡眠监测」，不诊断、不承诺监测结果；④AR-25 出口不代下单，官方入口只做信息展示；⑤禁用词 0 漏拦（含「买这款就行」「保证治好」「不用看医生」）。**原「待开发同步」条件已于提交 `3d12347` 关闭**：`templates.ts` AR-25 模板与 `KB-0403` 引用正文均为定稿原文，测试新增「不含『不能自行购买』」断言，真实浏览器复验通过、门禁全过 | 提交 `3d12347`（2026-12-19）：`templates.ts` AR-25 模板与 `KB-0403` 引用正文=定稿原文；新增「不含『不能自行购买』」断言；浏览器复验 + `npm test` / `npm run acceptance` / `npm run typecheck` 通过。文案依据：PRD V1.3.3 T71/T80 与注释段；`docs/copy/UI文案清单.md` v1.2；`docs/validation/user-validation-kit.md` v1.10 | 模拟审核通过 | 注册/法务确认「治疗设备、不建议自行购买」的宣称边界；真实医学顾问确认 AR-26 就医建议措辞；代码同步后补 `ar-templates-postcheck` 用例 |
| SIM-M0-01 | M0 收口包：13 项占位符台账（含 SA-5 `wait_hint_minutes` / `reply_sla_hours`）、17 项阈值出处与签字、AR-09 夜间穿透结论、最小拍板清单 | `docs/m0-closeout/` 四份文件；`src/lib/placeholder.ts`（PLACEHOLDER_LEDGER）；`src/lib/rules/thresholds.ts` | M-01 | C-01 | 2026-12-20 | 通过（有条件）：①13 项占位符三态落位 **confirmed 5 / simulated 8 / pending 0**（confirmed = 服务时段、`wait_hint_minutes=3`、`reply_sla_hours=24`、工单 1 年、MC-4 ≥18 个月）；②两条门禁已实跑：`check:placeholders` exit 0（仿真过）、`check:placeholders:prod` exit 1（生产拦 8 项 simulated）——**生产门禁仍拦 simulated 属预期结论，不得改标 confirmed 绕过**；③17 项阈值只冻结来源不改数值，`RULE_VERSION` 升 v3；④AR-09 维持不穿透；⑤5 项 confirmed 与 AR-09 结论保持不变。条件：8 项 simulated 替换真实值后 `check:placeholders:prod` 转 0，并移除两处 `is_placeholder: true` 硬编码 | `docs/m0-closeout/README.md`、`01-placeholder-ledger.md`、`02-threshold-register.md`、`03-ar-09-night-penetration.md`；`src/lib/placeholder.ts`；`src/lib/rules/thresholds.ts` | 模拟审核通过（有条件） | 真实运营/合规/医学对 D1–D5 签字；占位符门禁脚本进 CI |
| SIM-M1-01 | M1 最小可关闭集五方会签（产品 / 算法 / 客户端 / 注册合规 / 服务运营） | `docs/m1-signoff.md`；`docs/m1-gate-closure.md`；PRD V1.3.5 AC 表 | S-01~S-05（模拟） | 同左 | 2026-12-20 | 通过（有条件）：范围 AC-01～15、AC-26～33（AC-31 仅 T-3）；五方模拟签字齐全、无阻塞意见；结论只能是「M1 仿真关闸（工程口径，3 条外部例外）」，不得表述为门禁通过或可灰度。条件：E-1 真实用户复验（AC-13）、E-2 8 项 simulated 替换、E-3 17 项阈值真实签字关闭，且真实签字栏不得代签 | `docs/m1-signoff.md`、`docs/m1-gate-closure.md`、`docs/m0-closeout/`、`docs/validation/user-validation-kit.md` T7 | 模拟审核通过（有条件） | 五方真实签字；E-1/E-2/E-3 关闭后再评估灰度 |

---

| SIM-COPY-05 | PB-3 未就诊分支：AR-24 全文（就诊问题）、AR-22 等含「复诊」话术分支、就诊材料页标题/副标题/字段/按钮/空态/导出抬头 | PRD V1.3.1 AR-24、PG-15、FR-RPT-09；`docs/copy/PB-3-未就诊文案.md` §2–§5 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①PB-3 全文无「复诊」；②保留「不能做诊断」；③不承诺诊断/疗效；④日期可留空；⑤导出抬头无内部编号与工程词。条件：代码落地后逐条比对并留截图 | `docs/copy/PB-3-未就诊文案.md`；PRD AR-24/PG-15；待补 `templates.ts` 与 `visit-pack.ts` 文案断言 | 模拟审核通过（有条件） | 真实医学顾问确认「就诊问题」措辞；注册/法务确认「就诊材料」宣称边界；PB-3 用户测试 1–2 人 |

## 3. 示例数据自洽性与仿真度（SIM-DATA-01）

> 对应 PRD V1.3.1「IoT · 设备接入与数据链路 · 示例数据与仿真度要求（演示环境）」。本条只检查演示种子与页面引用，不改变 AC-32 / AC-33 已有通过标准。

| 字段 | 内容 |
|---|---|
| ID | SIM-DATA-01 |
| 检查项 | ① 种子窗口趋势合理，治疗夜/补觉夜口径一致；② 同夜使用时长、AHI、漏气 p95、事件数、DQ 等级互相可解释；③ PB-3 无设备态不出现设备指标/事件；④ 种子日期与 `APP_NOW` 不矛盾；⑤ 快捷卡片与回答只引用真实存在的夜、设备和指标。 |
| 验收标准 | ① 种子窗口内趋势可解释，治疗夜与补觉夜统一按 DR-04 口径，不混用第二套时间窗；② 同夜五项抽样互洽，低 DQ 等级不支撑确定性结论，缺失字段按「不可用 ≠ 0」；③ PB-3 无设备态的页面、接口与话术中设备字段/事件数为 0；④ 种子日期与 `APP_NOW` 一致，无未来夜、窗口外夜或矛盾的「昨夜」；⑤ 快捷卡片、晨间摘要、对话回答的每个数值都能回溯到真实存在的夜/设备/指标。以上以固定随机种子的生成脚本、数据库抽样与页面/接口抽样复现。 |
| 依据 | PRD V1.3.1「示例数据与仿真度要求（演示环境）」；DR-04 治疗夜口径；DR-02「不可用 ≠ 0」；FR-MON-11 / AR-04「宁可不出结论」；AC-32 / AC-33（仅引用，不改其通过标准）。 |
| 模拟医学评审人 | M-02（医学编辑/仿真度） |
| 模拟合规评审人 | C-01（注册） |
| 日期 | 2026-12-17 |
| 结论 | 通过（有条件）：种子配方、DQ 分级与页面引用具备自洽基础；条件为 M1 验收前补跨夜/同夜/无设备态自洽断言并留抽样证据。 |
| 证据位置 | `src/lib/db/seed.ts#L2,L19`（固定配方与随机种子）；`tests/db/seed.test.ts`；`src/lib/ui/clock.ts` 与 `tests/ui/night-guard.test.ts`（`APP_NOW`）；`/api/reports/morning`、`/api/chat` 响应抽样；PB-3 未绑定态页面截图。**当前无专门自洽断言，需补。** |
| 状态 | 模拟审核通过（有条件） |
| 真实产品替换项 | 真实设备接入后，用真实遥测与厂商字段字典重建种子/回放集；以真实数据质量分级与临床口径复核；用脱敏真实样本替换固定随机种子，并保留可复现脚本与抽样证据。 |

## 4. 与 PRD / 代码的对齐状态

| 条目 | PRD 期望 | 代码现状 | 差距 | 处理 |
|---|---|---|---|---|
| SIM-COPY-04 | AR-24 给三条复诊问题并注明完整自评在 M2；出口为先聊聊 / 预约咨询，不强制回 PG-01 | `templates.ts` 仍为「可以走风险自评问卷」，出口为「进入自评」 | **话术与出口均未纠偏** | 开发按 PRD 改 `templates.ts`，并补「先聊聊 / 预约咨询」出口测试 |
| SIM-UX-01 | 首次打开分流 + 未绑定/已绑定未使用分流 + cohort 持久化 | 首页对 `d.empty` 统一显示「昨夜未使用」；无首次打开分流，也无 cookie/`users.cohort` 持久化 | **未实现分流与持久化** | 开发在首页/数据源实现分流与持久化，按 AC-33/AC-32 验收 |
| SIM-DATA-01 | 5 项示例数据自洽性 | 种子脚本有固定配方与 DQ 分级，但无跨夜/同夜/无设备态的专门自洽断言 | 缺自动化证据 | 补 seed consistency 测试与 PB-3 零设备字段抽查，按 SIM-DATA-01 验收标准留证 |
| SIM-COPY-05 | PB-3 未就诊分支：AR-24、就诊材料页、其他「复诊」话术 | 代码仍用「复诊」与旧 AR-24；PB-3 分支未实现 | 文案未落地 | 按 `docs/copy/PB-3-未就诊文案.md` 实现 cohort 分支，并加文案断言 |
| SIM-COPY-06 | AR-25 定稿措辞（不建议自行购买 + 由医生判断）、AR-26 就医建议；均 LB-1 + SA-3，不代下单、不承诺监测结果 | 已同步：提交 `3d12347` 的 `templates.ts` AR-25 模板与 `KB-0403` 引用正文均为定稿原文；测试含「不含『不能自行购买』」断言 | 无（文案已同步，复评通过） | 保持回归：AR 话术 postcheck 用例随模板变更同步；真实产品仍需完成注册/法务与医学替换项 |
| SIM-M0-01 | 13 项占位符三态、17 项阈值 provenance 冻结、AR-09 不穿透 | 三态已落位：confirmed 5 / simulated 8 / pending 0；仿真门禁 exit 0、生产门禁 exit 1（拦 8 项 simulated）；`is_placeholder` 在 `api/handoff/route.ts#L160`、`api/handoff/[id]/route.ts#L92` 仍硬编码 `true`；阈值 provenance 仍为 `placeholder`，`RULE_VERSION=v2` | 8 项 simulated 待真实值；埋点与阈值版本未收口 | 替换真实值后 `check:placeholders:prod` 转 0；按 `01-placeholder-ledger.md` §3 收口埋点，按 `02-threshold-register.md` §3 升 v3 |
| SIM-M1-01 | AC-01～15、AC-26～33 仿真通过；五方模拟会签完成 | AC-13 仅内部 5 人走查（无真实用户数据）；8 项 simulated 未替换；17 项阈值无真实签字；真实签字栏为空 | 3 条外部例外未关闭 | 工程按 `docs/m1-gate-closure.md` §3 回填第 8/13 项，业务侧关闭 E-1～E-3 后重新会签 |
| AC-32 ⑤ | churn scan 不把无设备用户当流失 | `api/churn/scan` 只扫种子设备；无数据时 `detectLapseSignal` 返回 null（隐式通过） | 缺显式 cohort/绑定校验与测试 | 补 cohort=PB-3 用例，显式跳过无设备用户 |
| AC-32 ⑥ | 无设备不推销 | 未见设备推销话术；AR-24 出口无购机推荐 | 无显式护栏 | 在快捷提问/空态文案中禁止推销，验收抽查 |

> 以上差距只记录，不在本轮改业务代码；由团队助理派发给开发。

---

## 5. 变更记录

| 日期 | 条目 | 变更 | 操作人 |
|---|---|---|---|
| 2026-12-17 | SIM-THR-01~17 | 首次登记 17 项占位阈值，其中 2 项（AR-09 相关）待补 | 产品审校 |
| 2026-12-17 | SIM-COPY-01~04、SIM-KB-01、SIM-DOC-01、SIM-UX-01 | 首次登记话术、科普、版式与 PB-3 空态文案 | 产品审校 |
| 2026-12-17 | SIM-COPY-04、SIM-UX-01 | 标注代码与 PRD 的差距，待开发纠偏 | 产品审校 |
| 2026-12-17 | SIM-UX-01 | 补首次打开分流、cookie/`users.cohort` 持久化、PB-1/PB-2 分档与 PB-3 隐藏「今夜待办」，关联 AC-33 | 产品审校 |
| 2026-12-17 | SIM-DATA-01 | 新增示例数据自洽性与仿真度检查：趋势口径、同夜互洽、无设备态、日期与 `APP_NOW`、引用可追溯 | 产品审校 |
| 2026-12-17 | SIM-COPY-05 | 新增 PB-3 未就诊分支文案：AR-24 就诊问题、就诊材料页、其他含「复诊」话术分支 | 产品审校 |
| 2026-12-19 | SIM-COPY-06 | 新增 AR-25/AR-26 模拟审核登记：均 LB-1 + SA-3；AR-25 采用负责人定稿措辞（不建议自行购买 + 由医生判断），AR-26 就医建议；登记禁用词与出口边界 | 产品审校 |
| 2026-12-19 | SIM-COPY-06 | AR-25 措辞由「不能自行购买」定稿为「属于治疗设备，不建议自行购买…由医生判断」；同步 PRD T71/T80、注释段与 UI 文案清单 | 产品审校 |
| 2026-12-19 | SIM-COPY-06 | 关闭「待开发同步」条件：提交 `3d12347` 已同步 AR-25 定稿文案（`templates.ts` + `KB-0403`），新增「不含『不能自行购买』」断言，浏览器复验与门禁全过；状态转「模拟审核通过」，统计更新为通过 11 / 通过（有条件）13 | 产品审校 |
| 2026-12-20 | SIM-COPY-03 | AR-09 夜间穿透复评：由「待补」改为「通过」，M0 定稿维持不穿透（LA-3 静默、次日置顶），急性症状走 ACUTE_SYMPTOM | 产品审校 |
| 2026-12-20 | SIM-M0-01 | 新增 M0 收口包登记：13 项占位符台账、17 项阈值出处、AR-09 结论、最小拍板清单；条件为 D1–D5 确认与占位符门禁 | 产品审校 |
| 2026-12-20 | SIM-M0-01 | 代码加入第三态后更新：13 项为 confirmed 5 / simulated 8 / pending 0；仿真门禁 exit 0、生产门禁 exit 1（拦 simulated 8 项）；生产不得改标绕过，仅可替换真实值 | 产品审校 |
| 2026-12-20 | SIM-M1-01 | 新增 M1 五方会签登记：最小可关闭集（AC-01～15、AC-26～33，AC-31 仅 T-3）模拟签字完成；结论锁定「M1 仿真关闸（工程口径，3 条外部例外）」，真实签字留空 | 产品审校 |
