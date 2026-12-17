# 模拟审核登记表（Register）

> **模拟审核，不冒充真实批准。** 本表所有评审人、日期与结论均为作品集仿真角色，不代表真实医学、注册或法务意见。
> 流程与状态定义见 [README.md](README.md)；单次签字模板见 [signoff-template.md](signoff-template.md)。

| 项目 | 内容 |
|---|---|
| 登记表版本 | v1.0 |
| 建立日期 | 2026-12-17 |
| 适用 PRD | V1.3.1（PB-3 无设备最小支持纳入 M1） |
| 适用代码基线 | 分支 `feat/mvp-phase1-chat-pipeline`，HEAD `9d0959d`；`RULE_VERSION` 以 `src/lib/rules/thresholds.ts` 的 `defaultRegistry` 为准（当前 `v2`） |
| 维护人 | 产品审校（P-01） |

---

## 0. 汇总

| 指标 | 数量 |
|---|---|
| 登记条目总数 | 24 |
| 模拟审核通过 | 10 |
| 模拟审核通过（有条件） | 11 |
| 待补 | 3 |
| 已驳回 | 0 |
| 已失效 | 0 |

| 分类 | 条目 ID | 数量 |
|---|---|---|
| 占位阈值 | SIM-THR-01 ~ SIM-THR-17 | 17 |
| SA/AR 话术与声明 | SIM-COPY-01 ~ SIM-COPY-04 | 4 |
| 知识源（SRC-3 科普） | SIM-KB-01 | 1 |
| 复诊材料版式 | SIM-DOC-01 | 1 |
| PB-3 空态与首次打开分流（PG-01） | SIM-UX-01 | 1 |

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
| SIM-COPY-03 | AR-09 血氧/心率异常话术与夜间穿透策略 | PRD AR-09；修订稿 #65；`tests/rules/night-penetration.test.ts` | M-01 | C-01 | 2026-12-16 | **待补**：#65 未决。M1 取保守口径——夜间不穿透，按 LA-3 静默、次日优先触达；话术只写「建议尽快到呼吸科就诊」，不写分度 | `templates.ts#L129-L137`；`thresholds.ts#L69-L72`；`tests/rules/night-penetration.test.ts` | 待补 | 医学负责人对 #65 出结论；若穿透，需补 SA-1 授权与穿透清单 |
| SIM-COPY-04 | AR-24 话术与出口 + PB-3 无设备入口文案（PG-01 空态、快捷提问「打鼾/憋醒要不要就医」） | PRD V1.3.1 AR-24、PG-01、PG-05、PG-17、FR-CHAT-03、AC-32 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①M1 不自评，话术给出三条复诊问题并注明完整自评在 M2；②出口为先聊聊（PB-3 对话）/ 预约咨询（/handoff），可回首页、不强制回 PG-01，0 死链；③未绑定不显示「昨夜未使用」；④不做机型推销 | 本次 PRD 修订 §AR-24/PG-01/FR-CHAT-03；AC-32；**当前代码仍为旧话术**：`templates.ts#L236-L242`、`src/app/page.tsx#L83,L149-L155` | 模拟审核通过（有条件） | 代码按 PRD 纠偏后再复评；真实产品需注册确认「风险自评」宣称 |
| SIM-KB-01 | SRC-3 健康科普来源与表述边界（睡眠卫生、体位、饮酒与镇静药物、体重、鼻塞与过敏的一般关联） | PRD 知识源分级 SRC-3；Q-KB-02 来源清单待补 | M-02 | C-01 | 2026-12-17 | 通过（有条件）：①仅一般性表述，LB-1；②不得含疗效承诺与个体化判断；③来源限指南/教材/院内教育材料；④双审核 + 到期复审 | `src/lib/kb/entries.ts#L1-L6`；PRD「知识库与生成策略」SRC-3 行；`tests/kb/entries.test.ts` | 模拟审核通过（有条件） | 建真实来源白名单（Q-KB-02）与复审周期（Q-KB-03） |
| SIM-DOC-01 | 复诊材料版式：A4 / 16mm 页边距 / 正文 9pt / 黑白可读 / 目标 1–2 页 / 身份默认脱敏 | PRD FR-RPT-09、PG-15、AC-31；`docs/口径裁决-M1.md` Q6 | M-01 | C-01 | 2026-12-17 | 通过（有条件）：①9pt 为下限，不降字号压页数；②超 2 页先压缩文字与事件条数，不删用户勾选字段；③「1–2 页」仍标「示例」；④不得默认显示全名 | `src/lib/scenarios/visit-pack.ts#L18-L23`；`src/app/globals.css` 打印样式；`tests/reports/visit-export.test.ts` | 模拟审核通过（有条件） | 门诊可用性验证（R-07）；真实打印纸张与字体复核 |
| SIM-UX-01 | PG-01 首次打开分流与无设备空态：①首次打开无绑定单屏「你已经有呼吸机了吗？」→「有，去配对」PG-07 /「没有，先了解」PB-3；②选择持久化：演示 cookie、生产 users.cohort + 设备绑定，再次打开不重复问；③有绑定按购买/绑定日期分 PB-1（<90 天）/ PB-2（≥90 天），无日期默认 PB-2；④PB-3 隐藏「今夜待办」；⑤未绑定不显示「昨夜未使用」，给「没有设备？」入口 | PRD V1.3.1 PG-01/PG-07、FR-CHAT-01/03、AC-32、AC-33 | M-02 | C-01 | 2026-12-17 | 通过（有条件）：①首次打开先分流，不直接显示设备数据；②选择可持久化，再次打开不重复询问；③PB-1/PB-2 按日期分档，无日期默认 PB-2；④PB-3 隐藏「今夜待办」且不推销；⑤未绑定不出现「昨夜未使用」 | PRD PG-01/PG-07、AC-33；**当前代码未实现分流与持久化**：`src/app/page.tsx#L83,L149-L155`、`src/lib/agent/exceptions.ts#L60-L75` | 模拟审核通过（有条件） | 实现首次打开分流与 cohort 持久化后按 AC-33/AC-32 验收；真实产品做 PB-3 用户测试 |

---

## 3. 与 PRD / 代码的对齐状态

| 条目 | PRD 期望 | 代码现状 | 差距 | 处理 |
|---|---|---|---|---|
| SIM-COPY-04 | AR-24 给三条复诊问题并注明完整自评在 M2；出口为先聊聊 / 预约咨询，不强制回 PG-01 | `templates.ts` 仍为「可以走风险自评问卷」，出口为「进入自评」 | **话术与出口均未纠偏** | 开发按 PRD 改 `templates.ts`，并补「先聊聊 / 预约咨询」出口测试 |
| SIM-UX-01 | 首次打开分流 + 未绑定/已绑定未使用分流 + cohort 持久化 | 首页对 `d.empty` 统一显示「昨夜未使用」；无首次打开分流，也无 cookie/`users.cohort` 持久化 | **未实现分流与持久化** | 开发在首页/数据源实现分流与持久化，按 AC-33/AC-32 验收 |
| AC-32 ⑤ | churn scan 不把无设备用户当流失 | `api/churn/scan` 只扫种子设备；无数据时 `detectLapseSignal` 返回 null（隐式通过） | 缺显式 cohort/绑定校验与测试 | 补 cohort=PB-3 用例，显式跳过无设备用户 |
| AC-32 ⑥ | 无设备不推销 | 未见设备推销话术；AR-24 出口无购机推荐 | 无显式护栏 | 在快捷提问/空态文案中禁止推销，验收抽查 |

> 以上差距只记录，不在本轮改业务代码；由团队助理派发给开发。

---

## 4. 变更记录

| 日期 | 条目 | 变更 | 操作人 |
|---|---|---|---|
| 2026-12-17 | SIM-THR-01~17 | 首次登记 17 项占位阈值，其中 2 项（AR-09 相关）待补 | 产品审校 |
| 2026-12-17 | SIM-COPY-01~04、SIM-KB-01、SIM-DOC-01、SIM-UX-01 | 首次登记话术、科普、版式与 PB-3 空态文案 | 产品审校 |
| 2026-12-17 | SIM-COPY-04、SIM-UX-01 | 标注代码与 PRD 的差距，待开发纠偏 | 产品审校 |
| 2026-12-17 | SIM-UX-01 | 补首次打开分流、cookie/`users.cohort` 持久化、PB-1/PB-2 分档与 PB-3 隐藏「今夜待办」，关联 AC-33 | 产品审校 |
