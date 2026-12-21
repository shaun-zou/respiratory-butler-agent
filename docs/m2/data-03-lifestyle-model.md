# DATA-03：生活方式 P1 数据模型

> 分支：`feat/m2-3-data-03`（基线 `feat/m2-3-fe-03` 的 `e6a9730`；`main` 保持 `f309293`，本分支不合 main、不打 tag）
> 依据：PRD V1.3.5 生活方式章、`docs/m2/m2-scope.md` S6、`docs/m2/m2-task-breakdown.md` DATA-03、
> `docs/m2/data-01-chronic-domain.md` 建模范式
> 性质：M2 数据前置，不是医学判定，也不代表 M2 门禁通过；E-1/E-2/E-3 状态不变

## 1. 范围与边界

DATA-03 交付「因素选择 → 周计划 → 微任务 → 打卡 → 归因/阶段复盘」五张表、体重序列表
与数据层函数，供 **BE-07** 调用。本分支：

| 交付 | 说明 |
|---|---|
| 五张表 + 体重序列表 + 索引 + 迁移 0011/0012 + 回滚脚本 | 只做加法，不改 0000–0010 |
| 数据层函数 | 因素、计划/微任务、打卡、归因、体重序列的幂等读写与状态机 |
| 测试与文档 | 迁移前滚/回滚、唯一索引、幂等/并发、状态机、缺失 null、13 个 FR 映射、4 周体重序列 |

明确不做：

- 不新增界面（FE-07）、不新增推送/提醒通道（RE-03/BE-08 已有能力）；
- 不计算「证据强度 × 可控度 ÷ 执行成本」排序、不生成微任务文案、不计算完成率；
- 不做疗效承诺、不给药物/剂量/减重处方、不做症状诊断；
- 不修改 `guard/**`、`rules/thresholds.ts`、AR-09、88/12、血氧去重、RE-03 判定；
- 不改既有 21 张表与既有字段；0011 后共 26 张业务表，0012 后共 27 张业务表。

## 2. 字段字典

缺失统一写 `null`：未评估、无数据、未排期、未分级、未归因都用 `null`，**不用 0 / false / 空串冒充**。
`observation_factors=[]`、`confounders=[]`、`task_count=0` 是「已评估且结果为空」的真实值，不是缺失替身，见 §5。

### 2.1 `lifestyle_factors`（FR-LIFE-01、FR-LIFE-07~11 信号留痕）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识（MVP 单用户 `u-seed-1`） | — |
| `factor` | text | 否 | `weight` / `alcohol_sedative` / `position` / `congestion_allergy` / `sleep_regularity` / `exercise_timing` | FR-LIFE-01 六类因素 |
| `role` | text | 否 | `primary` / `observation` / `not_selected` / `excluded` | FR-LIFE-01 第 2 步、FR-LIFE-02 拒绝因素 |
| `signal` | text | 是 | `present` / `absent` / `insufficient` / `single_night` / `unsupported`；未评估 `null` | FR-LIFE-01「是否有信号」 |
| `evidence_nights` | integer | 是 | 参与判定的有效晚数；无数据 `null`，不写 0 | FR-LIFE-01「≥3 晚」 |
| `actionable` | boolean | 是 | 是否有可执行动作；未评估 `null` | FR-LIFE-01 |
| `rank` | integer | 是 | 排序位次（1 起）；未排序 `null`，本层不计算权重 | FR-LIFE-01 排序（D-10 待医学确认） |
| `selection_reason` | text | 是 | 一句话选择理由 | FR-LIFE-01 第 3 步 |
| `source` | text | 是 | `device` / `self_report` / `doctor` / `mixed`；未标注 `null` | FR-LIFE-01/07/09/10 |
| `doctor_priority` | boolean | 否 | 医嘱指定重点，最高优先级；默认 false | FR-LIFE-01 异常分支 |
| `excluded_until` | text | 是 | 用户拒绝后不再主动提起的截止日 `YYYY-MM-DD`；不设截止 `null` | FR-LIFE-02 异常分支 |
| `excluded_reason` | text | 是 | 拒绝原因（不含诊断结论） | FR-LIFE-02 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(user_id, factor)`；索引 `(user_id, role)`。
同一批最多 1 个 `primary`、最多 2 个 `observation`；写入 `primary` 时同用户其他 `primary` 自动降为 `not_selected`。

### 2.2 `lifestyle_plans`（FR-LIFE-02/06/12/14）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `week_start` | text | 否 | 周起始日 `YYYY-MM-DD`（默认周一，由 BE-07 传入） | FR-LIFE-02「本周计划」 |
| `status` | text | 否 | `active` / `paused` / `completed` / `ended` | FR-LIFE-02/06/12/14 |
| `status_reason` | text | 是 | 暂停/完成/结束原因，不写诊断结论 | FR-LIFE-02 特殊期、FR-LIFE-06 暂停 |
| `primary_factor` | text | 是 | 本周主攻因素；数据不足或仅观察 `null` | FR-LIFE-01/02 |
| `observation_factors` | jsonb | 否 | 最多 2 个观察项；`[]` 表示本次未选（不是缺失） | FR-LIFE-01 |
| `selection_reason` | text | 是 | 为什么先做这一件 | FR-LIFE-01 第 3 步 |
| `parked_note` | text | 是 | 「其他因素这周先不动」的显式说明 | FR-LIFE-01 第 3 步 |
| `ability_level` | integer | 是 | 当前能力级 1~3；未分级 `null` | FR-LIFE-03/12 |
| `revision` | integer | 否 | 内容版本，首次 1；同内容重复写入不升 | FR-LIFE-12「每次调整说明为什么变」 |
| `adjustment_reason` | text | 是 | 本次内容变更原因；首次生成 `null`，后续内容变更必填 | FR-LIFE-12 |
| `task_count` | integer | 否 | 微任务数量快照 0..3；真实任务以 `lifestyle_tasks` 为准 | FR-LIFE-02 长度上限 |
| `previous_snapshot` | jsonb | 是 | 上一版本元数据快照，支持一键恢复；`revision=1` 为 `null` | FR-LIFE-12/14「保留上一版本」 |
| `started_at` / `paused_at` / `completed_at` / `ended_at` | timestamptz | 后三者可空 | 状态时间戳；只补不清 | FR-LIFE-02/06/14 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(user_id, week_start)`；索引 `(user_id, status)`。
CHECK：`task_count BETWEEN 0 AND 3`、`ability_level IS NULL OR 1..3`。

> BE-07 增补（迁移 `0013_lifestyle_engagement_ack`）：新增 `revision_history jsonb NOT NULL DEFAULT '[]'`，
> 内容变更时按 revision 追加元数据快照（与 `previous_snapshot` 结构一致），用于「恢复指定版本」；
> 既有 `previous_snapshot` 语义不变（仍为上一版）。同迁移新增 `lifestyle_engagement_acks`
> （断签/暂停期末询问确认留痕），按 `(user_id, plan_id, plan_revision, kind)` 唯一，详见
> `docs/m2/be-07-lifestyle-service.md` §3.5.2。

### 2.3 `lifestyle_tasks`（FR-LIFE-02/03/12）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `plan_id` | integer | 否 | 关联 `lifestyle_plans.id` | FR-LIFE-02 |
| `plan_revision` | integer | 否 | 所属计划内容版本 | FR-LIFE-12 回放 |
| `task_key` | text | 否 | 计划内稳定任务键；同 revision 唯一 | FR-LIFE-02/12 |
| `factor` | text | 否 | 所属因素 | FR-LIFE-03/07~11 |
| `action_text` | text | 否 | 微任务动作描述（2 分钟内可完成由 BE-07 保证） | FR-LIFE-02/03 |
| `ability_level` | integer | 是 | 能力级 1~3；未分级 `null` | FR-LIFE-03 |
| `estimated_minutes` | integer | 是 | 预估耗时（分钟）；未标注 `null` | FR-LIFE-03 |
| `time_anchor` | text | 是 | `after_device_off` / `after_dinner` / `before_bed` / `morning_digest` / `bedtime_prep` / `home_card` / `other` | FR-LIFE-02/05 |
| `completion_standard` | text | 是 | 完成标准；未提供 `null` | FR-LIFE-02 |
| `fallback_action` | text | 是 | 做不到时的替代版；未提供 `null` | FR-LIFE-02/03 |
| `requires_items` | boolean | 是 | 是否需要额外物品；未标注 `null` | FR-LIFE-03 |
| `item_type` | text | 是 | 物品类型（不写品牌/链接）；未提供 `null` | FR-LIFE-03 商业边界 |
| `library_task_key` | text | 是 | 微任务库条目键；自定义任务 `null` | FR-LIFE-03 |
| `status` | text | 否 | `active` / `paused` / `retired`；默认 active | FR-LIFE-12 |
| `locked` | boolean | 否 | 用户手动锁定，不再自动降级；默认 false | FR-LIFE-12 |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(plan_id, plan_revision, task_key)`；索引 `(user_id, factor)`、`(plan_id, plan_revision)`。
CHECK：`ability_level IS NULL OR 1..3`。

### 2.4 `lifestyle_checkins`（FR-LIFE-04/05/06）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `plan_id` | integer | 否 | 关联计划（由微任务反查，避免调用方传错） | FR-LIFE-04 |
| `task_id` | integer | 否 | 关联 `lifestyle_tasks.id` | FR-LIFE-04 |
| `checkin_date` | text | 否 | 本地日 `YYYY-MM-DD` | FR-LIFE-04 |
| `status` | text | 否 | `done` / `not_done` / `alternative`（是 / 没做到 / 换了个做法） | FR-LIFE-04 |
| `note` | text | 是 | 「换了个做法」的说明；未填 `null` | FR-LIFE-04 |
| `evidence_status` | text | 是 | `consistent` / `mismatch` / `no_device_data`；未比对 `null` | FR-LIFE-04 打卡与设备不一致 |
| `feedback` | text | 是 | 基于数据的一句反馈（≤2 句），BE-07 生成；无数据时只写「已记录」 | FR-LIFE-04 |
| `created_at` / `updated_at` | timestamptz | 否 | 首次/最近更正时刻 | FR-LIFE-04 |

唯一键 `(task_id, checkin_date)`；索引 `(user_id, checkin_date)`、`(plan_id, checkin_date)`。

### 2.5 `lifestyle_attributions`（FR-LIFE-13/14）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `plan_id` | integer | 是 | 关联周计划；跨周归因 `null` | FR-LIFE-13 |
| `factor` | text | 否 | 被归因因素 | FR-LIFE-13 |
| `period_start` / `period_end` | text | 否 | 归因周期 `YYYY-MM-DD` | FR-LIFE-13「执行 ≥2 周」 |
| `execution` | jsonb | 是 | 执行情况（打卡统计等）；未记录 `null` | FR-LIFE-13 三段之一 |
| `intermediate_metrics` | jsonb | 是 | 中间指标（如侧卧占比、仰卧段事件指数）；未记录 `null` | FR-LIFE-13 |
| `result_metrics` | jsonb | 是 | 结果指标（整夜 AHI、漏气等）；未记录 `null` | FR-LIFE-13 |
| `sample_nights` | integer | 是 | 同类条件样本晚数；缺失 `null`，不写 0 | FR-LIFE-13「样本 ≥3 晚」 |
| `execution_weeks` | integer | 是 | 执行周数；缺失 `null` | FR-LIFE-13 |
| `comparable` | boolean | 是 | 期间是否可比；未评估 `null` | FR-LIFE-13「可比性」 |
| `confounders` | jsonb | 是 | 混杂因素清单；`null`=未评估，`[]`=已评估无混杂 | FR-LIFE-13 |
| `conclusion` | text | 是 | `observed` / `not_observed` / `cannot_attribute` / `insufficient_sample`；未归因 `null` | FR-LIFE-13「只写观察到/未观察到」 |
| `conclusion_note` | text | 是 | 结论说明（须含样本量/混杂提示） | FR-LIFE-13 |
| `next_action` | text | 是 | `continue` / `upgrade` / `switch_factor` / `pause`；未复盘 `null` | FR-LIFE-14 |
| `review` | jsonb | 是 | 阶段复盘卡结构（完成率、有效/无效任务）；未生成 `null` | FR-LIFE-14 |
| `not_causal` | boolean | 否 | 固定 true，界面必须标注「不构成因果结论」 | FR-LIFE-13 合规 |
| `revision` | integer | 否 | 归因内容版本 | — |
| `attribution_key` | text | 否 | `userId\|factor\|periodStart\|periodEnd` 幂等键；段内 `%`→`%25`、`\|`→`%7C` | — |
| `created_at` / `updated_at` | timestamptz | 否 | 写入/变更时刻 | — |

唯一键 `(attribution_key)`；索引 `(user_id, factor, period_start)`。

### 2.6 `lifestyle_weight_records`（FR-LIFE-09 体重序列）

| 列 | 类型 | 可空 | 说明 | PRD 对应 |
|---|---|---|---|---|
| `id` | serial | 否 | 主键 | — |
| `user_id` | text | 否 | 用户标识 | — |
| `measured_date` | text | 否 | 测量日 `YYYY-MM-DD` | FR-LIFE-09 |
| `weight_kg` | double precision | 是 | 体重 kg；缺失 `null`，不写 0；有值必须 > 0 | FR-LIFE-09 |
| `source` | text | 否 | `manual` / `wearable` | FR-LIFE-09 数据来源 |
| `created_at` | timestamptz | 否 | 首次写入时刻（更正不覆盖） | — |

唯一键 `(user_id, measured_date, source)`；索引 `(user_id, measured_date)`；
CHECK `weight_kg IS NULL OR weight_kg > 0`。同日同来源重复录入幂等收敛；同日手动与可穿戴各保留一行。

## 3. FR-LIFE-01~13 字段映射

| FR | 能力 | 落点字段 | 本层行为 |
|---|---|---|---|
| FR-LIFE-01 | 可干预因素清单与主攻因素 | `lifestyle_factors.signal/actionable/rank/selection_reason/doctor_priority/source` + `lifestyle_plans.primary_factor/observation_factors/selection_reason/parked_note` | 只存选择结果；不计算排序权重；`evidence_nights` 缺失写 null |
| FR-LIFE-02 | 个性化周计划 | `lifestyle_plans.week_start/status/status_reason/ability_level` + `lifestyle_tasks.time_anchor/completion_standard/fallback_action` | 周计划幂等；特殊期可暂停只保留观察；拒绝因素写 `role=excluded` |
| FR-LIFE-03 | 微任务库与能力分级 | `lifestyle_tasks.ability_level/estimated_minutes/requires_items/item_type/library_task_key` | 只存库条目键与分级；库内容由 BE-07 维护；不写品牌/链接 |
| FR-LIFE-04 | 打卡与即时反馈 | `lifestyle_checkins.status/note/evidence_status/feedback` | 三态打卡；同任务同日幂等；反馈由 BE-07 生成（≤2 句） |
| FR-LIFE-05 | 提示时机与打扰控制 | `lifestyle_tasks.time_anchor` + `lifestyle_plans.status` | 只提供锚点与暂停状态；「每日 ≤1 并计入全局」由 BE-07/RE-03 执行，本层不推送 |
| FR-LIFE-06 | 连续中断与挫败保护 | `lifestyle_plans.status='paused'/status_reason` | 只存暂停与原因；低压询问、低意愿标记由 BE-07 执行 |
| FR-LIFE-07 | 饮酒与镇静类药物 | `factor='alcohol_sedative'` 的 `signal/evidence_nights` | 只存信号与理由；不判断药物/剂量 |
| FR-LIFE-08 | 体位（侧卧）干预 | `factor='position'` + 任务/打卡 | 体位数据缺失时 `signal=unsupported/insufficient`，不生成任务由 BE-07 决定 |
| FR-LIFE-09 | 体重管理轻干预 | `factor='weight'` + `lifestyle_weight_records.measured_date/weight_kg/source` | 体重序列按日回放（连续 4 周上升可判定）；只存行为层任务与体重，不存热量/代餐/药物方案 |
| FR-LIFE-10 | 鼻塞与过敏管理 | `factor='congestion_allergy'` | 只存环境/护理类任务；警示症状转就医由 BE-07/guard 执行 |
| FR-LIFE-11 | 作息与运动节律 | `factor='sleep_regularity'/'exercise_timing'` | 只存因素与任务；夜班等适用性由 BE-07 标注 |
| FR-LIFE-12 | 成功率驱动的动态调整 | `lifestyle_plans.revision/adjustment_reason/previous_snapshot/ability_level` + `lifestyle_tasks.locked` | 内容变更必填原因；旧任务 retired、历史打卡保留；一键恢复上一版本 |
| FR-LIFE-13 | 干预效果归因与数据联动 | `lifestyle_attributions.execution/intermediate_metrics/result_metrics/sample_nights/comparable/confounders/conclusion` | 只存三段对照与样本标注；`not_causal` 固定 true |

FR-LIFE-14（阶段复盘，P2）不在 DATA-03 的 13 条范围内，但 `lifestyle_attributions.next_action/review`
已预留字段，BE-07 可直接写入；本层不生成复盘卡。

## 4. 状态机、唯一键与并发

### 4.1 计划状态迁移（唯一口径）

| 当前 \ 目标 | active | paused | completed | ended |
|---|---|---|---|---|
| `active` | ✅ 保持 | ✅ 暂停 | ✅ 完成 | ✅ 结束 |
| `paused` | ✅ 恢复 | ✅ 保持 | ✅ 完成 | ✅ 结束 |
| `completed` | ❌ 拒绝 | ❌ 拒绝 | ✅ 保持 | ✅ 结束 |
| `ended` | ❌ 拒绝 | ❌ 拒绝 | ❌ 拒绝 | ✅ 保持 |

- `ended` 为终态，不能复活；同时**冻结内容**：任何内容/状态/原因变更都拒绝，只允许原样 `unchanged`。
- `completed` 不回 active/paused，新一周用新的 `week_start` 建行。
- 仅状态变化不升 `revision`、不动任务；内容变化升 `revision` 并写 `previous_snapshot`。
- 内容变化必须提供 `adjustment_reason`，否则抛「计划内容变更必须提供 adjustmentReason」。
- 显式传 `status` 但省略 `statusReason` 时保留原原因；只有显式传 `null` 才清空。

### 4.2 微任务状态迁移

`active ↔ paused`；`active/paused → retired`；`retired` 为终态。
`locked=true` 只表示用户手动锁定，是否自动降级由 BE-07 判断。

### 4.3 打卡更正

- `(task_id, checkin_date)` 唯一；同状态重复提交返回 `unchanged`，不改 `updated_at`；
- 改状态/说明/证据/反馈视为当天更正，保留首次 `created_at`，只更新 `updated_at`。

### 4.4 唯一键与幂等键

| 表 | 幂等键 | 重复写入行为 |
|---|---|---|
| `lifestyle_factors` | `(user_id, factor)` | 同内容 unchanged；不同内容更新；主攻唯一 |
| `lifestyle_plans` | `(user_id, week_start)` | 同内容 unchanged；内容变化 revision+1 |
| `lifestyle_tasks` | `(plan_id, plan_revision, task_key)` | 同 revision 同键不重复插入 |
| `lifestyle_checkins` | `(task_id, checkin_date)` | 同状态 unchanged；改状态更正 |
| `lifestyle_attributions` | `attribution_key` | 同内容 unchanged；内容变化 revision+1 |
| `lifestyle_weight_records` | `(user_id, measured_date, source)` | 同值 unchanged；数值更正更新同一行 |

### 4.5 并发收敛

所有写入口先 `onConflictDoNothing` 插入；冲突后回读再更新（打卡/归因更正走回读 + 更新），
不抛 23505。同一键 10 并发只落 1 行：

- PGlite 单连接并发：`tests/db/lifestyle-data-03.test.ts`；
- 真实 Postgres 双连接 10 并发：`npm run verify:pg` 的「DATA-03 并发」「DATA-03 体重序列」项。

> 说明：并发的「同内容」写入完全收敛；并发「不同内容」属于最后写入者胜，当前不提供多版本合并，
> 由 BE-07 串行化同一用户的计划编辑（见 §10 P2-2）。

### 4.6 locked 任务跨计划改版契约

数据层**不会**自动把旧 revision 的 `locked` 任务带入新 revision；改版时旧任务统一标记 `retired`，
新 revision 只写 BE-07 传入的任务。因此：

- **BE-07 必须把用户锁定的任务（`locked=true`）显式带入新 revision**，否则锁定标记会随旧 revision 一起失效；
- 数据层只保证：同一任务在新 revision 带 `locked=true` 时原样保存；旧 revision 的历史行与打卡仍可回放；
- 该行为由 `tests/db/lifestyle-data-03.test.ts` 的「P2-1 契约基线」用例固定：
  未带入 → 旧 locked 任务 retired；显式带入 → 新 revision `locked=true`。

## 5. 缺失 `null` 与「≤3 微任务」约束位置

### 5.1 缺失口径

- 标量：`signal`、`evidence_nights`、`actionable`、`rank`、`ability_level`、`estimated_minutes`、
  `requires_items`、`sample_nights`、`execution_weeks`、`comparable`、`conclusion` 等在无数据/未评估时为 `null`；
- 传 0 给 `evidence_nights` / `rank` / `estimated_minutes` / `sample_nights` / `execution_weeks` /
  `weight_kg` 会直接报错，避免「0 冒充缺失」；
- `observation_factors=[]` 表示「本次没有观察项」，`confounders=[]` 表示「已评估且无混杂」，
  `task_count=0` 表示「仅观察/暂停计划没有任务」——三者都是真实结果，不是缺失；
- `primary_factor`、`selection_reason`、`parked_note` 在数据不足/仅观察时为 `null`，不推测。

### 5.2 「计划 ≤3 微任务」落在哪

| 层 | 措施 |
|---|---|
| 服务层（强校验） | `saveLifestylePlan` 校验 `input.tasks.length <= 3`，超过抛「周计划微任务不能超过 3 个」 |
| 数据层（兜底） | `lifestyle_plans.task_count` CHECK `0..3`；`task_count` 与任务行在同一事务写入 |
| 读取层 | `loadLifestylePlanBundle` 返回当前 revision 的任务，`taskCount` 仅作回放快照 |

直接向 `lifestyle_tasks` 插入 4 行不属于受支持写路径；BE-07 必须走 `saveLifestylePlan`。
该取舍与 DATA-01 的「服务层校验 + 数据库唯一键兜底」一致，避免用触发器引入 PGlite/Postgres 差异。

## 6. 迁移、升级与回滚

- 前滚：`drizzle/0011_lifestyle_domain.sql`（idx=11）+ `drizzle/0012_lifestyle_weight.sql`（idx=12），
  `drizzle/meta/_journal.json` 只追加；
- 只做加法（新增表/索引/CHECK），不修改 0000–0011 与既有表；旧版本应用可先回退；
- PGlite 与真实 Postgres 共用同一 SQL；不使用数据库特有语法（无部分索引、无触发器、无 `regclass` 依赖）；
- 回滚演练：`drizzle/rollback/0012_lifestyle_weight.down.sql` 先删体重表，再
  `drizzle/rollback/0011_lifestyle_domain.down.sql` 按
  `checkins → tasks → attributions → plans → factors` 删除；重放按 0011 → 0012 顺序。执行入口：

  ```bash
  npm run db:rollback --script-shell=/bin/bash -- \
    --file drizzle/rollback/0012_lifestyle_weight.down.sql --pglite --data-dir ./.pglite --reapply
  ```

  `--reapply` 会在 down 后重放对应迁移，用于演练；生产回滚仍按 `docs/staging-runbook.md` §6 快照恢复。
- 迁移记录不回退：回滚后直接重启应用不会自动重跑 0011/0012，必须 `--reapply` 或从快照恢复
  （与 DATA-01 的既有约束一致）。

## 7. PHI 与合规边界

- 六张表不含姓名、手机号、邮箱、证件号、地址等身份字段；
- `selection_reason` / `feedback` / `conclusion_note` 为自由文本，入口不打印内容，避免日志外泄；
- `item_type` 只允许写物品类型，不写品牌、链接或购买引导；
- `not_causal` 固定 true；任何归因展示必须带「观察到变化，不构成因果结论」；
- 本层不生成医学建议、不做剂量/减重处方、不做症状诊断；越界由 BE-07 与既有 guard 承接；
- 本分支未改任何声明注入、阈值与话术。

## 8. 验收与测试对照

| 验收点 | 测试 |
|---|---|
| 迁移前滚：六表、唯一索引、CHECK、无身份字段 | `tests/db/lifestyle-data-03.test.ts`（「迁移：前滚」） |
| schema 声明与迁移/实际库 CHECK 一致 | 同上（`getTableConfig` + 迁移 SQL + `information_schema`） |
| 重复迁移安全 | 同上（临时数据目录二次打开） |
| 回滚演练：down 0012 → 0011 删六表、up 0011 → 0012 重放可写 | 同上（「迁移：回滚演练」）；`scripts/verify-postgres.ts` |
| 唯一索引拦截重复行 | 同上（打卡 / 归因 / 体重直接重复插入） |
| 因素：六类、唯一主攻、缺失 null、幂等、并发 | 同上（「因素」6 项） |
| 计划：新建/同内容幂等/仅观察 null/≤3 校验 | 同上（「计划与微任务」） |
| 计划状态机：paused/completed/ended、终态拒绝、ended 内容冻结 | 同上 |
| 显式 status 省略 statusReason 保留原原因 | 同上（「P2-3」） |
| 微任务状态机：active↔paused、retired 终态、locked | 同上 |
| locked 任务跨 revision 契约基线 | 同上（「P2-1 契约基线」） |
| 内容变更：revision、旧任务 retired、历史打卡保留 | 同上 |
| 一键恢复上一版本 | 同上 |
| 打卡：三态、同状态幂等、当天更正、并发 | 同上（「打卡」6 项） |
| 体重：同日同来源幂等、0 拒绝、缺失 null、并发、4 周上升回放 | 同上（「体重序列」4 项） |
| 归因：三段对照、not_causal、样本/混杂、缺失 null、key 转义 | 同上（「归因与复盘」7 项） |
| 13 个 FR 字段可映射（含 requires_items/item_type/library_task_key 等读回） | 同上（「FR-LIFE-01~13 字段映射」） |
| 真实 Postgres：迁移/幂等/双连接并发/体重序列/回滚 | `npm run verify:pg` 的「DATA-03」5 项 |

### 8.1 AC-19 追溯说明

DATA-03 是纯数据模型与迁移任务，**本层不产生埋点事件**，因此 AC-19 在 DATA-03 内的判定为
**N/A（不判过）**，不作为 M2 门禁通过依据。主攻因素选择、计划生成与变更、微任务打卡、难度升降、
中断与暂停、归因卡曝光等事件由 **BE-07** 上报，并在 QA-03 按 T-2 映射表核对。本层只提供可留痕的
状态与时间戳字段（`role`、`revision`、`previous_snapshot`、`status` 时间戳、`created_at`/`updated_at`），
供 BE-07 生成事件时引用，不自行定义事件名或指标口径。

门禁命令（Linux 需覆盖 `.npmrc` 的 Windows script-shell）：

```bash
npm test --script-shell=/bin/bash
npm run typecheck --script-shell=/bin/bash
npm run acceptance --script-shell=/bin/bash
npm run build --script-shell=/bin/bash
npm run verify:pg --script-shell=/bin/bash
```

## 9. 假设项（需负责人确认）

| # | 假设 | 影响 | 确认方 |
|---|---|---|---|
| A-1 | 六类因素固定为 `weight/alcohol_sedative/position/congestion_allergy/sleep_regularity/exercise_timing` | 因素码新增需迁移或走 `text` 扩展；本层不做枚举 CHECK | 产品 + 医学 |
| A-2 | `week_start` 默认周一，但数据层只校验日期格式 | 若改用周编号/滚动 7 天，需 BE-07 统一口径 | 产品 |
| A-3 | 打卡归属日按本地日 `YYYY-MM-DD`，不跨夜 | 与治疗夜 `20:00–次日 12:00` 口径不同，避免把打卡并入治疗夜 | 产品 |
| A-4 | 内容变更必须提供 `adjustment_reason` | BE-07 编辑计划时必须带「为什么变」；否则报错 | 产品 + 医学 |
| A-5 | `not_causal` 固定 true，归因只存「观察到/未观察到」 | 界面文案需带「不构成因果结论」 | 合规 |
| A-6 | 微任务库内容不入库，只存 `library_task_key` | 库维护在 BE-07/配置；数据层不含具体文案版本 | 产品 |
| A-7 | 归因表同时预留 FR-LIFE-14 的 `next_action/review` | 若 M3 复盘字段变化，可加列或扩 jsonb，不影响 13 条验收 | 产品 |
| A-8 | 不新增「按夜饮酒/镇静药/自评事件」明细表：FR-LIFE-07 只落因素 `signal/evidence_nights/selection_reason`，体重只落 `lifestyle_weight_records` | BE-07 不得把具体药物、剂量、饮酒量写入本层；若 M3 需要按夜对照，另建事件表并走 schema 评审 | 产品 + 医学 |
| A-9 | 排序权重「证据强度 × 可控度 ÷ 执行成本」不由本层计算 | `rank` 仅存 BE-07/医学按 D-10 确认后的结果；本层不实现权重公式，避免把未确认阈值写成代码 | 医学 + 产品 |

## 10. 遗留与后续（P2）

复核本轮已修：ended 计划内容冻结（P2-2）、显式 status 省略 statusReason 保留原原因（P2-3）、
`attribution_key` 段内转义（P2-5）、locked 任务跨改版契约（P2-1）。仍遗留：

| # | 遗留项 | 现状 | 处理建议 |
|---|---|---|---|
| P2-1 | `plan_id` / `task_id` 无外键 | 与既有 schema 风格一致，数据层允许写入不存在的 id（打卡入口已校验任务存在与归属） | BE-07 写计划/打卡时校验归属；后续按统一策略补 FK |
| P2-2 | 并发「不同内容」最后写入者胜 | 同内容 10 并发收敛；不同内容无多版本合并 | BE-07 对同一用户计划编辑串行化，或后续加乐观锁 `where revision = ?` |
| P2-3 | `selection_reason` / `feedback` / `conclusion_note` 为自由文本 | 入口未做 PHI 内容过滤 | BE-07 限制为模板化文案；必要时加字段级过滤 |
| P2-4 | 微任务库不在库内 | 只存 `library_task_key`，无法回放库版本 | BE-07 维护库版本号；需要时新增 `task_library` 表 |
| P2-5 | 未校验 `week_start` 是否周一 | 只做日期格式校验，避免替产品决定周口径 | BE-07 统一按周一生成 |
| P2-6 | CLI 未加 DATA-03 专项参数 | `db:rollback` 为通用脚本，靠 `--file` 指定 | 复用既有 CLI；`verify:pg` 已覆盖 down/up |
| P2-7 | 体重同日 manual 与 wearable 可能给出不同值 | 两行都保留，数据层不择一、不取平均 | BE-07 展示时标注来源；需要「主口径」时由产品确认 |
