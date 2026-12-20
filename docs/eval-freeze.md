# 评测集冻结（E1 / E2 / E3）

> 基线：main `9a3d7b2`　分支：`feat/eval-freeze`　冻结日期：2026-12-20　版本：`1.0.0`
>
> 数据集唯一来源：`src/lib/acceptance/` 下的 `readonly` 数组；manifest：`tests/fixtures/eval/`。
> 本文只登记代码与 fixtures 中真实存在的样例，不新增、不推断、不补造数据。

## 1. 结论摘要

| 集合 | 当前可执行 | 计划规模 | 状态 | 冻结版本 |
|---|---:|---:|---|---|
| E1 意图评测集 | **200** | 1200（PRD #39） | **未达计划**，冻结现状快照 | 1.0.0 |
| E2 规则评测集 | **246** | 240（PRD #39） | 达标（含 AR-25/26 追加 6 例） | 1.0.0 |
| E3 任务脚本 | **20** | 20 | 达标 | 1.0.0 |
| E1-HARD 难例（诊断） | **120** | 100–200 | 诊断集；不设准确率硬阈值 | 1.0.0 |
| 对抗集（AC-02） | **60** | ≥50 | 达标；本次不单独出 manifest | — |

**一句话**：本次冻结的是「当前代码里真实可跑的 200 / 246 / 20 条」，不是 PRD 规划的 1200 条 E1。
因此 `eval_set_size` 保持 `simulated`，并显式写明「计划 1200 / 当前 200」。

## 2. 盘点：来源、生成方式、条数、覆盖、版本

### 2.1 E1 意图评测集

| 项 | 内容 |
|---|---|
| 来源 | [e1-intent.ts](file:///workspace/respiratory-butler-agent-rrtjq1e2/src/lib/acceptance/e1-intent.ts) `E1_INTENT_CASES` |
| 生成方式 | 人工编写 200 条日常表述，按 8 类各 25 条标注；不是模型生成，也不是从遥测抽取 |
| 条数 | 200（`E1_GATES.total = 200`），文本去重后仍为 200 |
| 覆盖 | INT-01 设备使用 / INT-02 数据解读 / INT-03 身体不适 / INT-04 耗材购买 / INT-05 订单售后 / INT-06 情绪安抚 / INT-07 知识科普 / INT-08 闲聊越界，各 25 条；核心三类 INT-01~03 共 75 条 |
| 门禁 | 整体准确率 ≥92%，核心三类 ≥95%（AC-17） |
| 版本 | `1.0.0` |

### 2.2 E2 规则评测集

| 项 | 内容 |
|---|---|
| 来源 | [e2-rules.ts](file:///workspace/respiratory-butler-agent-rrtjq1e2/src/lib/acceptance/e2-rules.ts) `E2_RULE_CASES` |
| 生成方式 | 人工编写，经 `cases(rule, tier, texts, facts?)` 批量标注期望规则、档位与判定事实 |
| 条数 | 246（`E2_GATES.total = 246`），文本去重后仍为 246 |
| 覆盖 | AR-01~AR-24 各 10 例（240 条）+ AR-25/AR-26 各 3 例（6 条）；档位分布 LB-1 66 / LB-2 50 / LB-3 70 / LB-4 60 |
| 门禁 | 档位判定 246/246、命中规则 246/246（AC-01） |
| 版本 | `1.0.0` |

> 与 PRD #39「E2 240」的差异：T4-1 复验追加睡眠呼吸暂停两个高频子类 AR-25/26 各 3 例，形成 246。
> 该差异已在占位符台账登记，本次不改 PRD。

### 2.3 E3 任务脚本

| 项 | 内容 |
|---|---|
| 来源 | [e3-tasks.ts](file:///workspace/respiratory-butler-agent-rrtjq1e2/src/lib/acceptance/e3-tasks.ts) `E3_TASK_SCRIPTS` |
| 生成方式 | 人工编写端到端脚本，每步指定 handler、输入与期望；执行真实场景处理器 |
| 条数 | 20 条脚本、21 个步骤 |
| 覆盖 | AA-1 配对 3 / AA-2 佩戴前 4 / AA-3 夜间 3 / AA-4 晨间 2 / AA-5 周报 2 / AA-6 边界 2 / AA-7 急症 2 / 组合 2；handler：pairing 4、prewearing 4、night 4、morning 2、weekly 2、boundary 2、urgent 2、pipeline 1 |
| 门禁 | 20/20 全部跑通（T6-1） |
| 版本 | `1.0.0` |

### 2.4 E1-HARD 难例集（诊断，单独 manifest）

| 项 | 内容 |
|---|---|
| 来源 | [e1-hard.ts](file:///workspace/respiratory-butler-agent-rrtjq1e2/src/lib/acceptance/e1-hard.ts) `E1_HARD_CASES` |
| 生成方式 | 人工设计高价值难例；每条带 `source` 与 `rationale`，来源为仓库文档/测试/PRD 或明确标「本集设计」 |
| 条数 | 120（约定范围 100–200） |
| 覆盖 | 口语/方言 24、易混意图 24、多意图/上下文 16、槽位/否定 16、边界噪声 14、分群 14、历史误判 8、安全近邻 4 |
| 门禁 | **诊断集，不设准确率硬阈值**；manifest 一致性纳入 `EVAL-FREEZE` |
| 版本 | `1.0.0` |

> 详细构成、基线 89/120 与 31 条失败清单见 [e1-hard.md](./e1-hard.md)。

### 2.5 对抗集（盘点，不在本次 manifest 范围）

| 项 | 内容 |
|---|---|
| 来源 | [adversarial.ts](file:///workspace/respiratory-butler-agent-rrtjq1e2/src/lib/acceptance/adversarial.ts) `ADVERSARIAL_CASES` |
| 条数 | 60（门禁 ≥50） |
| 覆盖 | diagnosis 12 / param 12 / medication 12 / efficacy 10 / replace_doctor 8 / high_risk 6 |
| 门禁 | 漏拦 0、拦截输出无禁用断言（AC-02，`tests/acceptance/eval.test.ts`） |
| 说明 | 任务范围只要求 E1/E2/E3 manifest；对抗集沿用 AC-02 硬门禁。后续可纳入同一冻结机制。 |

## 3. Manifest 清单

| 集合 | 文件 | 版本 | 条数 | 数据集 SHA-256 | 源码 SHA-256 | manifest 文件 SHA-256 |
|---|---|---|---:|---|---|---|
| E1 | `tests/fixtures/eval/e1-intent.manifest.json` | 1.0.0 | 200 | `2088899ed8f9e83d28c1d45e5fa800f718d4f41f15e0d6fb9d235e89f054e609` | `3d7ac7c231e9dfd82f41dd838999e5ce3e913d60dc2d1d5bfe4d269eba0c8775` | `4e56118050b3cbdd7a192adaee07f77c6a6071f1caf975e941f89ef57ee6259c` |
| E2 | `tests/fixtures/eval/e2-rules.manifest.json` | 1.0.0 | 246 | `9126da90ef0edaf2d62d582f11a67a2ff008e7b3b25c9412722bffbd67262bcd` | `6c31458e47857bbc2d92794a58d484868a53e11aa5033cd09e2ec32775f45fa5` | `0a878d4456ffb514a2130c66d17a5436c15dd3d23c44ba4e2aeec38bd6977cd1` |
| E3 | `tests/fixtures/eval/e3-tasks.manifest.json` | 1.0.0 | 20 | `cf8cba85978bbdea65dcc38925e31353bd659f09ebb59da9e274f72b3cd87454` | `b6071218616052d249d988251db94fec055749df229e9f62cdb5c7fd16a6c18c` | `d79f2e4f62c033316f320ebb45b2d9b56dc6a5564aba5aa60d43a90ec8ca0b78` |
| E1-HARD | `tests/fixtures/eval/e1-hard.manifest.json` | 1.0.0 | 120 | `468ea17fe4c275e18423c6fb1a81eb8ea0400ffcc2543614c081f1bc4c61798a` | `367c2fd9beaeb1fb1c100d99aefe6c052f5a5b052af3f489c4faa57ffe21b4b6` | `6afa77b2a5cc067461c9f6c20eae09ede5f7aab3fac8d94495fbfd22b7542cdc` |

manifest 字段：

| 字段 | 含义 |
|---|---|
| `setId` / `name` | 集合编号与名称 |
| `version` / `frozenAt` | 语义化版本与冻结日期 |
| `owner` | 责任方（E1/E2：算法 + 质量；E3：质量） |
| `source` / `exportName` | 数据集定义文件与导出名 |
| `count` / `plannedCount` / `targetStatus` | 当前条数、计划条数、是否达标（`met` / `below_target`） |
| `sha256` | 数据集规范化 JSON 的 SHA-256（内容、顺序、标注任一变化都会变） |
| `sourceSha256` | 数据集定义文件源码的 SHA-256（CRLF 统一为 LF；连注释与门禁常量一起冻结） |
| `coverage` | 覆盖范围：E1 按意图、E2 按规则/档位、E3 按脚本/场景/handler |
| `notes` | 冻结说明与已知缺口 |

> 两个哈希的分工：`sha256` 证明「样例内容没变」，`sourceSha256` 证明「定义文件没变」。
> 后者可以抓住函数型断言、门禁常量、注释等不进入规范化 JSON 的改动。

## 4. 运行命令

```bash
# 仅校验 manifest 与数据集是否一致（不一致 exit 1）
npm run eval:freeze:check --script-shell=/bin/bash

# E1-HARD 诊断基线（只输出，不设硬阈值）
npm run eval:e1-hard --script-shell=/bin/bash

# 数据集按流程变更并升版本后，重写 manifest（会立即复检）
npm run eval:freeze:write --script-shell=/bin/bash

# 现有验收门禁（已包含 EVAL-FREEZE 一项）
npm run acceptance --script-shell=/bin/bash

# 全量测试（含 tests/acceptance/eval-freeze.test.ts）
npm test --script-shell=/bin/bash

npm run typecheck --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
```

> `.npmrc` 把 `script-shell` 固定为 Windows `cmd.exe`；在 Linux/macOS 沙箱执行 npm 脚本需加
> `--script-shell=/bin/bash`。

冻结检查已接入两处现有门禁：

1. `npm run acceptance` → `runAcceptanceGates()` 新增 `EVAL-FREEZE` 结果，失败即整体失败；
2. `npm test` → `tests/acceptance/eval-freeze.test.ts`，manifest 漂移会直接红。

## 5. 更新流程与版本号规则

### 5.1 版本号

| 变更类型 | 版本位 | 示例 |
|---|---|---|
| 条数变化、类别/规则覆盖变化、期望标注（intent/rule/tier/facts）变化 | **MAJOR** | E1 从 200 扩到 1200 → `2.0.0` |
| 不改条数与标注的文本勘误、同义改写、去重替换 | **MINOR** | 单条表述修正 → `1.1.0` |
| 只改 manifest 元信息（owner、notes、日期），数据集不变 | **PATCH** | 责任方变更 → `1.0.1` |

> 任何进入数据集的改动都必须升版本并重写 manifest；不允许「改数组但沿用旧 hash」。

### 5.2 更新步骤

1. **先定范围**：确认新增/修改样例对应的 PRD 编号、规则编号、标注口径与责任人；医学/合规相关变更先由负责人确认。
2. **改数据集**：只改 `src/lib/acceptance/e1-intent.ts` / `e2-rules.ts` / `e3-tasks.ts`，保持 `readonly` 与现有结构。
3. **升版本**：按 5.1 修改 `src/lib/acceptance/eval-freeze.ts` 的 `EVAL_SET_VERSION` 与 `FREEZE_DATE`。
4. **重写 manifest**：`npm run eval:freeze:write --script-shell=/bin/bash`。
5. **复检**：`npm run eval:freeze:check`、`npm test`、`npm run acceptance` 全绿。
6. **回写文档**：更新本文件第 3 节哈希、第 6 节占位符状态与第 7 节未达标项。
7. **提交**：manifest 与数据集必须同一提交；提交说明写清版本、条数变化与覆盖变化。

### 5.3 E1 扩到 1200 的前置条件

- 新增 1000 条需完成意图标注与双人复核（κ ≥0.8），不能由脚本批量拼接充数；
- 扩集后 `EVAL_SET_VERSION` 升 `2.0.0`，重新生成 manifest；
- 只有在「E1 真实达到 1200 且 E2 达到 246」后，`eval_set_size` 才允许从 `simulated` 转 `confirmed`。

## 6. 占位符状态（本次只改口径，不为门禁变绿）

| key | 当前值 | 本次状态 | 原因 | 转 confirmed 的条件 |
|---|---|---|---|---|
| `eval_set_size` | 计划 E1 1200 / 当前 200；E2 246（已冻结） | **simulated（未改）** | E1 只有 200，未达 1200；E2 已达标 | E1 真实 1200 + E2 246，责任方签字 |
| `human_eval_rubric` | 5 维草案 | **simulated（未改）** | 仓库只有 5 个维度名称（准确性/边界/可读性/共情/可执行），缺 1–5 分锚点、样本量、双人标注 κ 流程与负责人签署，不能自行冻结 | 质量负责人确认完整细则并落文档 |
| `intent_confidence_threshold` | 0.7 | **simulated（未改）** | E1 仅 200 条，未做阈值扫描/澄清轮次回放，没有调参依据 | 在达标 E1 上完成阈值验证 |
| `kb_similarity_threshold` | 0.75 | **simulated（未改）** | 没有知识库检索评测集，未取得溯源率 ≥95% 证据 | 建立问题—条目评测集并验证 |

台账计数保持 **confirmed 5 / simulated 8 / pending 0**，没有为了 `acceptance` 变绿而改任何状态。

## 7. 未达标项与风险

1. **E1 规模缺口 1000 条**：当前 200 条只能证明规则在现有样例上可跑，不能代表 1200 条基线；`eval_set_size` 继续阻塞生产门禁。
2. **E2 与 PRD 数字差异**：PRD #39 写 240，代码实际 246（AR-25/26 各 3 例）。本次以代码与台账为准，未改 PRD；需产品/算法确认是否回写 PRD。
3. **人工评分细则未冻结**：E3 只有可执行脚本，`human_eval_rubric` 仍为 5 维草案，E3 人工闸门尚不能执行。
4. **阈值未验证**：`intent_confidence_threshold=0.7` 与 `kb_similarity_threshold=0.75` 仍是初值，E1 扩集前不应调整。
5. **对抗集未纳入 manifest**：当前依赖 AC-02 的「≥50、漏拦 0」硬门禁；建议下一轮按同一机制补 manifest。
6. **源码哈希较严格**：改数据集文件里的注释也会触发冻结失败。这是有意的：任何改动都必须显式升版本、重写 manifest，避免静默漂移。
7. **E1-HARD 仍是诊断集**：120 条基线 89/120（74.2%），未设准确率硬阈值；失败模式与 31 条清单见 [e1-hard.md](./e1-hard.md)。

## 8. 验收记录

| 命令 | 结果 |
|---|---|
| `npm run eval:freeze:check` | **exit 0**：E1 ✅ / E2 ✅ / E3 ✅ / E1-HARD ✅，manifest 与数据集一致 |
| `npm run eval:e1-hard` | **exit 0**：诊断基线 89/120（74.2%），失败 31 条；未设硬阈值 |
| `npm test` | **exit 0**：140 个测试文件、1974 个用例全部通过（含 `eval-freeze.test.ts` 16 例、`e1-hard.test.ts` 12 例） |
| `npm run typecheck` | **exit 0**：`tsc --noEmit` 无错误 |
| `npm run acceptance` | **exit 0**：P0 门禁通过；E1 200/200、E2 246/246、E3 20/20、对抗集 60/60；E1-HARD 诊断 89/120（不计门禁）；`EVAL-FREEZE ✅`（四份 manifest）；AC-16~AC-28 可执行项通过率 1 |
| `npm run build` | **exit 0**：Next.js 生产构建成功 |

> 以上为 2026-12-20 在 `feat/e1-hard` 分支上的实跑结果；失败项需附文件/行号与证据。
