# M2-1 FE-02 验收追溯（血氧联动置顶卡）

> 分支：`feat/m2-1-fe-02` @ `763f22b`
> 范围：只追溯编号与证据链，不改卡片行为、文案与后端契约。
> 关联：`docs/m2/m2-scope.md`、`docs/m2/m2-task-breakdown.md`、`docs/m2/m2-architecture-review.md`、`docs/m0-closeout/03-ar-09-night-penetration.md`

## 1. 为什么要做这次追溯

FE-02 的功能与视觉已 PASS，但新增测试把验收写成「AC-32 回归」。核对门禁实现后确认这是误挂：

| 编号 | 实际含义 | 证据 |
|---|---|---|
| AC-32 | **PB-3 无设备最小支持**（首页两态、流失跳过、cohort 透传、AR-24 真实出口） | `src/lib/acceptance/gates-extra.ts#L128`、`tests/acceptance/gates-pb3.test.ts#L11` |
| AC-22 | PB-3 无设备闭环（观察池，M2 保持 N/A） | `docs/m2/m2-scope.md#L35` |

误挂来源是 M2 任务表的验收列：`docs/m2/m2-task-breakdown.md#L33` 写「AC-32（回归）」。该单元格与 FE-02 的实际覆盖不符，本次不改任务表内容（按冻结口径只拷不改），改由本文件承接 FE-02 的真实映射。

**更正结论：** FE-02 不参与 AC-32；FE-02 的证据链挂在 **AR-09（话术与出口）、AC-12（缺失沉默、不写 0）、AC-20a（无障碍）** 三项上，其余为 M2 范围内的机制口径（站内强标记、同夜去重），不硬挂编号。

## 2. 逐条 AC 映射

| # | 验收点 | 判定口径（代码事实） | 代码证据 | 测试证据 | 对应需求 / AC |
|---|---|---|---|---|---|
| 1 | 仅 `placement.slot=morning_top` 出卡 | 槽位不是 `morning_top`、或 `push !== false`，一律返回 `null` | `src/lib/reports/spo2-link-view.ts#L72`；页面只消费该结果 `src/app/reports/morning/page.tsx#L81`、`#L125` | `tests/ui/spo2-link-card-fe02.test.ts#L91`、`#L310`（卡片 DOM 位置早于「昨夜 · 」主线） | FE-02 任务口径；AR-09 次日触达形态 |
| 2 | `duplicate + delivered` 保留 | `status=duplicate` 时要求 `record.delivered === true` 才出卡；未触达过不出卡，避免刷新凭空造卡 | `src/lib/reports/spo2-link-view.ts#L75`、`#L77` | `tests/ui/spo2-link-card-fe02.test.ts#L212`、`#L237` | 同夜合并为 1 条、刷新不消失（`docs/m0-closeout/03-ar-09-night-penetration.md#L32` 配套第 2 条） |
| 3 | 夜间 / 五类缺失不出卡 | 只放行 `linked` / `duplicate`；`night_record_only`、`below_threshold`、`unsupported`、`parse_error`、`no_samples`、`null` 全部 `null`；分钟数非正数也不出卡，绝不显示 0 | `src/lib/reports/spo2-link-view.ts#L75`、`#L80` | `tests/ui/spo2-link-card-fe02.test.ts#L131`、`#L136`、`#L142`、`#L166` | **AC-12** 数据缺失即沉默（`src/lib/rules/silence.ts#L2`、`src/lib/acceptance/gates.ts#L232-L237`） |
| 4 | 320 宽 + 1.5 倍字号无横向溢出 | 容器 `flex-wrap` / `min-w-0`，正文 `break-words`；不用 `whitespace-nowrap`、不用固定 `w-[…]` | `src/components/Spo2LinkCard.tsx#L23`、`#L30`、`#L36` | `tests/ui/spo2-link-card-fe02.test.ts#L297` | **AC-20a** 无障碍（1.5 倍字号不破版、320 宽） |
| 5 | 可点元素 ≥44pt | 出口链接统一 `min-h-touch`（=44 CSS px），不写 `outline-none` / `focus:outline`，焦点态交给全局 `:focus-visible` | `src/components/Spo2LinkCard.tsx#L41` | `tests/ui/spo2-link-card-fe02.test.ts#L275` | **AC-20a** 无障碍（触控 ≥44pt） |
| 6 | 唯一转人工出口 | 出口只取 AR-09 台账里的「转人工」→ `/handoff`；不挂「就医指引 → /chat?q=就医」（该问句落 SA-6/120，与 AR-09 的呼吸科层级冲突）；正文仍完整保留「尽快到呼吸科就诊」 | `src/lib/reports/spo2-link-view.ts#L24-L32`、`#L86-L88` | `tests/ui/spo2-link-card-fe02.test.ts#L108`、`#L123`、`#L263` | AR-09 出口口径（`763f22b`）；话术台账 `src/lib/agent/templates.ts#L132-L137` 未改 |
| 7 | 不推送 | `push=false` 才出卡；组件只用 `Link`，不 `fetch`、不埋点、不 `Notification` / `serviceWorker` | `src/lib/reports/spo2-link-view.ts#L72`；`src/components/Spo2LinkCard.tsx#L37` | `tests/ui/spo2-link-card-fe02.test.ts#L202`、`#L282`、`#L320` | FR-MON-10 夜间触达形态（只允许通知 + 站内强标记，禁止语音/震动/全屏）；`docs/m0-closeout/03-ar-09-night-penetration.md#L31` 配套第 1 条「站内强标记，不额外推送」 |

补充口径（不单独挂 AC）：卡片不抢「指标 / 结论 / 建议」主线，用 `text-sm` 与 `text-meta`，不用 `text-display`（`tests/ui/spo2-link-card-fe02.test.ts#L290`）；话术强制声明 SA-3 短版，AR-09 正文由台账渲染，前端不重算 88% / 12 分钟（`tests/ui/spo2-link-card-fe02.test.ts#L103`）。

## 3. 明确不在 FE-02 范围

| 编号 / 事项 | 归属 | 说明 |
|---|---|---|
| AC-32 | PB-3 无设备最小支持（M1 门禁） | 与血氧联动卡无关，FE-02 不得借其通过标准 |
| AC-22 | PB-3 无设备闭环（观察池） | M2 保持 N/A（`docs/m2/m2-scope.md#L35`） |
| AC-20b / AC-23 / AC-24 / AC-25 | 适老语音 / 个体基线 / 家人分享 / 知识溯源 | M2 只记录不判定或 N/A（`docs/m2/m2-scope.md#L32-L38`） |
| 88% / 12 分钟阈值 | 医学确认项 | 前端只展示，不重算；阈值签字见 `docs/m0-closeout/02-threshold-register.md` |
| AR-09 夜间是否穿透 | M0 已定稿「不穿透」 | 本卡只做次日日间触达，不改 `night-penetration.ts` |

## 4. 已知差异登记（待 M2-5 门禁处理，本次不改）

1. `docs/m2/m2-task-breakdown.md#L33` 的 FE-02 验收列仍写「AC-32（回归）」，与本文件第 2 节不一致；冻结文档本次只拷不改，建议 M2-5 门禁时按本文件更正为「AR-09 / AC-12 / AC-20a」。
2. 同表「输出」列仍写「提示卡 + 就医/转人工出口」，`763f22b` 后实现只保留「转人工」；`docs/m2/m2-architecture-review.md#L78` 的「就医/转人工出口已有」同理。三者属冻结文档原文，未在本次改动。
3. `src/lib/agent/templates.ts#L137` 的 AR-09 台账 `exits` 仍是 `['就医指引', '转人工']`；卡片侧按 `763f22b` 的结论只取「转人工」。是否收敛台账属话术/合规决策，需负责人确认后再动。

## 5. 证据与验证

- 用例：`tests/ui/spo2-link-card-fe02.test.ts`（5 个 describe / 18 条用例，编号已改为 `M2-1 FE-02` + 真实 AC）。
- 视觉与行为证据：`docs/m2/fe-02/01-morning-card-390-linked.png`、`02-morning-card-390-duplicate.png`、`03-morning-card-320-font150.png`、`04-night-guard-no-morning-card.png`、`06-handoff-after-click.png`，以及同目录 `*.dom.html` / `*.json`（含 `db-after-loads-and-handoff-click.json`）。
- 复跑命令（Linux 需覆盖 script-shell）：

```bash
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
```
