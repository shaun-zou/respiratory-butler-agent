# DATA-01 首批：慢病域数据模型与迁移

> 分支：`feat/m2-2-data-01`（基线 `feat/m2-1-fe-02` 的 `b3cc316`，即 M2-1 tip）
> 依据：PRD V1.3.5、`docs/m2/m2-task-breakdown.md` DATA-01、`docs/m2/m2-architecture-review.md` §2.2/§3.1
> 性质：M2 数据前置，不是医学判定；E-1/E-2/E-3 状态不变，不代表 M2 通过

## 1. 范围与批次

DATA-01 是「L（M+M）」任务，拆两批。本分支只交**首批**，次批按 `m2-task-breakdown.md` 留 M2-4。

| 批次 | 内容 | 本分支 |
|---|---|---|
| 首批 | 合并症标签、随访计划、随访执行与小结（FR-CHR-01/02/03） | 交付 |
| 首批附带 | 随访所需的 14 晚治疗夜输入窗可用性（只读，不计算指标） | 交付 |
| 次批 | 用药提醒与依从记录（FR-CHR-05）、医嘱回填（FR-CHR-06）、耗材衔接（FR-CHR-11） | 不建表、不实现，M2-4 处理 |

明确不做：风险分层计算（RE-04）、随访意图与对话状态机（BE-04）、慢病页面（FE-04）、
周报对比基线服务（BE-03/FR-RPT-05）。本分支不新增诊断、不新增个体判断、不改 guard 与阈值。

## 2. 字段字典

缺失统一用 `null`：未排期、未分层、未完成都写 `null`，**不用 0 或空串冒充**；
标签的 `not_diagnosis` 固定 `true`，界面必须标注「来自你的自述/回填，非诊断」。

### 2.1 `chronic_tags`（FR-CHR-01 第 1–2 步）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识（MVP 单用户 `u-seed-1`） | — |
| `tag` | text | 否 | `hypertension` / `diabetes` / `obesity` / `copd` / `heart_failure` / `atrial_fibrillation` | FR-CHR-01 合并症清单 |
| `status` | text | 否 | `candidate` / `confirmed` / `rejected`；候选不参与风险分层 | FD-54、FR-CHR-01 第 2 步 |
| `source` | text | 否 | `self_report` / `visit_backfill` / `third_party` / `wear_days_rule` | FR-CHR-01 触发条件 |
| `source_note` | text | 是 | 来源备注，只写来源类型，不写身份信息 | FR-CHR-01 |
| `not_diagnosis` | boolean | 否 | 固定 `true` | FR-CHR-01「非诊断」 |
| `candidate_at` | timestamptz | 否 | 进入候选的时刻，确认后不变 | FR-CHR-01 留痕 |
| `decided_at` | timestamptz | 是 | 确认/否认时刻；候选期为 `null` | FR-CHR-01 第 2 步 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(user_id, tag)`：同一标签只有一行当前状态，重复导入收敛，不产生重复候选。

### 2.2 `follow_up_plans`（FR-CHR-01 第 3 步、FR-CHR-02）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `plan_key` | text | 否 | `general`（常规追踪）或标签码 | FR-CHR-01 异常分支「否认全部 → 常规追踪」 |
| `status` | text | 否 | `active` / `paused` / `frozen` / `ended` | FR-CHR-01「可按项修改与暂停」 |
| `status_reason` | text | 是 | 暂停/冻结原因（如孕产期、术后），不写诊断结论 | FR-CHR-01 异常分支 |
| `owner` | text | 否 | `agent` / `provider` / `hospital` | FR-CHR-01「责任方」 |
| `channel` | text | 否 | `in_app` / `phone` / `visit` | FR-CHR-01「触达方式」 |
| `cadence_days` | integer | 否 | 随访周期（天），由用户确认的计划草案写入；**不设默认值** | FR-CHR-01「随访周期」；D-7 待确认 |
| `content_items` | jsonb | 否 | `adherence` / `ahi_vs_baseline` / `leak` / `symptoms` / `medication_adherence` / `weight` | FR-CHR-01「随访内容项」 |
| `risk_tier` | text | 是 | `stable` / `attention` / `high_risk`；**只存不算**，由 RE-04 写入 | FR-CHR-02；避免未分层被写成「稳定」 |
| `next_due_date` | text | 是 | `YYYY-MM-DD`；未排期为 `null` | FR-CHR-01 |
| `revision` | integer | 否 | 内容变更 +1，重复写入同内容不升版本 | FR-CHR-01「可按项修改」 |
| `started_at` / `paused_at` / `frozen_at` / `ended_at` | timestamptz | 后三者可空 | 状态时间戳 | FR-CHR-01 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(user_id, plan_key)`：一个用户一个计划键只有一行。

### 2.3 `follow_up_records`（FR-CHR-03）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `plan_id` | integer | 否 | 关联 `follow_up_plans.id` | FR-CHR-03 |
| `due_date` | text | 否 | 计划到期日 `YYYY-MM-DD` | FR-CHR-03 触发条件 |
| `status` | text | 否 | `pending` / `completed` / `expired` / `declined` / `aborted` | FR-CHR-03 异常分支 |
| `answers` | jsonb | 否 | 结构化回访，**问题 ≤5 个**，`answer` 可为 `null` | FR-CHR-03「问题不超过 5 个」 |
| `summary` | jsonb | 是 | 关键指标变化 / 用户自述 / 需关注项 / 建议动作 | FR-CHR-03 小结四段 |
| `needs_manual_review` | boolean | 否 | 回答矛盾 → 不追问第三轮，标注待人工核实 | FR-CHR-03 异常分支 |
| `escalated` | boolean | 否 | 高危表述 → 中止问卷并转人工 | FR-CHR-03 异常分支 |
| `data_window` | jsonb | 是 | 本轮引用的 14 晚窗口与可用晚数（只记录，不判定） | FR-CHR-03「关键指标变化」样本标注 |
| `completed_at` | timestamptz | 是 | 完成时刻 | FR-CHR-03 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(plan_id, due_date)`：同一计划同一到期日只保留一行，重复到期/重复提交不新增。

## 3. 状态与幂等

- 标签：`candidate → confirmed | rejected`；否认保留留痕（不删行），但 `listConfirmedChronicTags` 不返回。
- 计划：`active ↔ paused / frozen`，`ended` 为终态；内容签名（状态、责任方、渠道、周期、内容项、下一随访日）
  一致时返回 `unchanged`，不改 `revision` 与 `updated_at`。
- 随访记录：按 `(plan_id, due_date)` 幂等；`status=completed` 时补 `completed_at`。
- 所有唯一键由数据库兜底，PGlite 与 Postgres 行为一致；三个写入口先 `onConflictDoNothing` 插入，
  冲突后回读再更新，10 并发同键不抛 23505，只落 1 行（双连接用例见 `verify:pg`）。

### 3.1 计划状态迁移表（唯一口径）

`ended` 为终态，任何「复活」都拒绝；`active` / `paused` / `frozen` 之间可互转（含原地保持）。

| 当前 \ 目标 | active | paused | frozen | ended |
|---|---|---|---|---|
| `active` | ✅ 保持 | ✅ 暂停 | ✅ 冻结 | ✅ 结束 |
| `paused` | ✅ 恢复 | ✅ 保持 | ✅ 冻结 | ✅ 结束 |
| `frozen` | ✅ 解冻 | ✅ 暂停 | ✅ 保持 | ✅ 结束 |
| `ended` | ❌ 拒绝 | ❌ 拒绝 | ❌ 拒绝 | ✅ 保持 |

- 更新计划时未显式传 `status`，保留 `current.status`，不会默认回 `active`；
- 状态未变时保留 `paused_at` / `frozen_at` / `ended_at`，编辑内容不会清空时间戳；
- 非法迁移抛 `非法状态迁移：from → to`，不落库。

## 4. 随访输入窗（14 晚口径）

`src/lib/chronic/follow-up-input.ts` 只读汇总，不改任何阈值与判定：

- 窗口常量直接复用 `rules/baseline.DEFAULT_WINDOW_NIGHTS`（14），不另立数字；因此周报与个人基线
  「不足 14 晚回退绝对标准并标注」的行为完全不变。
- 只统计 `is_nap=false` 的治疗夜；同一夜多设备取最差质量（A/B/C/D 字典序即严重序）。
- A/B 级计为可用，C/D 级不参与（AC-12），如实给出 `excludedNights`。
- 状态四值：`ok`（14 晚可用）、`insufficient_sample`（有效 <14）、`dq_limited`（有夜但全为 C/D）、
  `no_sample`（无治疗夜）。不给指标值、不补 0、不写推测值。
- 跨夜按既有 `resolveNight` 口径（20:00–次日 12:00 同一夜，12:00 起为补觉），本层不新增第二套口径。

## 5. 迁移、升级与回滚

- 前滚：`drizzle/0007_chronic_domain.sql`，迁移记录追加 `idx=7`；PGlite 与 Postgres 共用同一文件。
- 只做加法（新增表/索引），旧版本镜像不认识新表，可先回退应用；不修改既有表与字段。
- 回滚演练：`drizzle/rollback/0007_chronic_domain.down.sql`，按 `follow_up_records → follow_up_plans → chronic_tags`
  顺序删除。执行入口：

  ```bash
  npm run db:rollback --script-shell=/bin/bash -- \
    --file drizzle/rollback/0007_chronic_domain.down.sql --pglite --data-dir ./.pglite --reapply
  ```

  `--reapply` 会在 down 后重放同名 up 迁移，用于演练；生产回滚仍按 `docs/staging-runbook.md` §6
  的快照 dump/restore，不依赖本脚本。
- 重复迁移安全：drizzle 迁移表去重；同数据目录二次打开不报错（测试覆盖）。
- 升级路径提示：回滚脚本不回退 drizzle 迁移记录；因此回滚后若直接重启应用，迁移器不会重跑 0007，
  必须用 `--reapply` 或从快照恢复。该限制已写入脚本文本输出。

## 6. PHI 与合规边界

- 三张表不含姓名、手机号、邮箱、证件号、地址等身份字段；`source_note` 只允许来源类型描述。
- 脚本与数据层不打印标签、问答原文或小结内容，避免日志外泄。
- 标签、随访小结属于健康信息；对外导出、权限与字段勾选由 BE-04/FE-04 按授权实现，本层不提供接口。
- 任何界面展示必须带「非诊断」与 SA-3 类声明；本分支不改话术与声明注入。

## 7. 验收与测试对照

| 验收点 | 测试 |
|---|---|
| 迁移前滚：三表与唯一索引、无身份字段列 | `tests/db/chronic-data-01.test.ts` |
| 重复迁移安全 | 同上（临时数据目录二次打开） |
| 回滚演练：down 删表、up 重放可写 | 同上；`scripts/verify-postgres.ts` |
| 正常：候选/确认/否认、计划与小结落库 | 同上 |
| 幂等/重复导入：标签、计划、随访记录 | 同上 |
| 样本不足：有效 11/14 晚与缺口 | `tests/db/chronic-follow-up-window.test.ts` |
| DQ C/D 排除、无样本、全 DQ 降级 | 同上 |
| 跨夜边界：23:50 与次日 00:10 同一夜，12:00 补觉 | 同上 |
| 14 晚口径与 M1 一致 | 同上（常量断言） |
| 默认值与迁移一致（`content_items` / `answers`） | `tests/db/chronic-data-01.test.ts`（`information_schema.columns.column_default` + 省略字段插入） |
| 状态机：paused/ended 不因编辑复活、ended 终态 | 同上 |
| 并发：10 并发同键只落 1 行 | 单连接并发见 vitest；真实双连接 10 并发见 `verify:pg` 的「DATA-01 并发」三项 |

### 7.1 AC-19 追溯说明

DATA-01 是纯数据模型与迁移任务，**本层不产生埋点事件**，因此 AC-19 在 DATA-01 内的判定为
**N/A（不判过）**，不作为 M2 门禁通过依据。慢病标签确认、随访计划变更、随访完成/中止等事件的
埋点与「事件 → MB」映射由 **BE-04** 承接，并在 QA-03 按 T-2 映射表核对；本分支只提供可留痕的
状态与时间戳字段（`candidate_at` / `decided_at` / `revision` / `status` 时间戳 / `completed_at`），
供 BE-04 生成事件时引用，不自行定义事件名或指标口径。

门禁命令（Linux 需覆盖 `.npmrc` 的 Windows script-shell）：

```bash
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run verify:pg --script-shell=/bin/bash
```

## 8. 未决与限制

- D-5（用药/医嘱呈现边界）、D-7（随访频次）未确认：本次不设默认周期、不做用药/医嘱表、不写剂量建议。
- `risk_tier` 只存不算：分层规则属 RE-04，本层不输出「稳定/关注/高风险」结论。
- 随访调度、对话回访与页面属 BE-04/FE-04；本层只交数据结构与只读输入窗。
- 「周报对比基线（FR-RPT-05/BE-03）」不在 DATA-01 范围；本分支未改周报接口、人群对照或 14 晚回退逻辑。

## 9. 遗留 P2

以下问题不影响本批验收，但需在 BE-04/FE-04 或后续批次处理：

| # | 遗留项 | 现状 | 处理建议 |
|---|---|---|---|
| P2-1 | `follow_up_records.plan_id` 无外键/服务层存在性校验 | 数据层允许写入不存在的 plan_id（无 FK，与既有 schema 风格一致） | BE-04 写入口校验计划存在且属于同一用户 |
| P2-2 | `saveFollowUpRecord` 为全量覆盖语义 | 重复提交会用新值覆盖 `answers` / `summary`，不做字段级合并 | BE-04 明确「每次提交整份小结」，或改为按字段合并并留修订 |
| P2-3 | `source_note` 可能写入 PHI | 字段为自由文本，入口未做内容过滤 | PD-02 确认口径；必要时限制为来源类型枚举，禁止写姓名/电话/病历号 |
| P2-4 | `assertDate` 只做格式与可解析校验 | `2026-02-31` 这类日历非法日期可能被 `Date` 归一化 | 改为严格日历校验（回读年月日是否一致） |
| P2-5 | `loadFollowUpWindow` 先取全量夜再在内存截取 14 晚 | 30 夜种子无压力，长期数据量大时多读 | 改为 SQL `order by night_date desc limit 14`，口径不变 |
| P2-6 | CLI 无自动化测试 | `scripts/db-rollback.ts` 仅由 `verify:pg` 间接覆盖 down/up，未跑 CLI 参数解析 | 补 CLI 冒烟（参数校验、非法路径拒绝、`--reapply`） |

