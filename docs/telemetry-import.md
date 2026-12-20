# 遥测导入说明（0.2.0 · 阶段 3）

把设备云/随访系统导出的真实格式遥测文件导入 staging，用于验证治疗夜口径、DQ 分档、晨间摘要与七个场景。
字段字典与 `src/lib/telemetry/fields.ts`（FD-01~FD-21）及 `telemetry_segments` 列名一一对应。

> 导入**不会**替换模拟器、不会改规则与话术；只负责「文件 → 校验 → 落库」。
> 仓库内样例为**示例数据，待审核**，不得作为临床依据对外。

## 1. 命令

```bash
# 默认目标：PGlite（PGLITE_DIR，缺省 ./.pglite）
npm run import:telemetry -- samples/telemetry/30-nights.json

# 指向 staging / 本机 Postgres
DATABASE_URL=postgresql://breath:breath_staging_pw@127.0.0.1:5432/breath \
  npm run import:telemetry -- samples/telemetry/30-nights.csv

# 只校验不写库
npm run import:telemetry -- samples/telemetry/30-nights.json --dry-run

# 跳过错误行，导入其余（退出码仍为 1）
npm run import:telemetry -- <file> --skip-errors

# 显式指定格式（扩展名不是 .json/.csv 时）
npm run import:telemetry -- <file> --format csv
```

退出码：`0` 全部成功；`1` 有校验错误、文件不可读或落库失败。导入前会自动执行迁移。

## 2. 文件格式

### 2.1 列（JSON 键名 = CSV 表头）

| 列 | 必填 | 类型 | 说明 |
| --- | --- | --- | --- |
| `device_sn` | ✅ | string | FD-01 设备序列号；一次导入只允许一个设备 |
| `model` | ✅ | string | FD-02 机型 |
| `firmware` | | string | FD-03，缺省 `unknown` |
| `night_date` | ✅ | `YYYY-MM-DD` | FD-04 治疗夜（按 DR-04 归夜后的开始日） |
| `segment_no` | ✅ | int ≥ 1 | FD-05 段序号，幂等键组成部分 |
| `start_ts` / `end_ts` | ✅ | ISO8601 含时区 | FD-06，必须 `end_ts > start_ts` |
| `usage_minutes` | | number / 哨兵 | FD-07 有效运行时长（分钟） |
| `event_index` | | number / 哨兵 | FD-08 呼吸事件指数（次/小时） |
| `leak_median` / `leak_p95` | | number / 哨兵 | FD-09 / FD-10 |
| `pressure_avg` / `pressure_p95` | | number / 哨兵 | FD-11 / FD-12，cmH₂O |
| `mode` | | `CPAP/APAP/BiPAP/ASV/unknown` | FD-13，大小写不敏感，无法识别按 `unknown` |
| `alarm_codes` | | 数组 / `A1\|A2` | FD-14，空 = 无报警（与「未上报」严格区分） |
| `spo2_avg` / `spo2_min` / `hr_avg` | | number / 哨兵 | FD-15 / FD-16 |
| `spo2_samples` | | 数组 / JSON 字符串 | DATA-02 原始血氧分钟样本 `[{at,spo2}]`，单样本代表 1 分钟；缺省 = 未提供原始样本 |
| `position` | | 对象 / `unsupported` | FD-17 体位占比 `{supine,lateral,prone,upright}`，各 0–1 |
| `data_completeness` | ✅ | 0–1 | FD-18 |
| `clock_drift_seconds` | ✅ | int | FD-19，`|值| > 120` 由质量层判 C |
| `source_channel` | | `cloud/ble/file` | FD-20，缺省 `file` |
| `ingested_at` | | ISO8601 | FD-21，缺省导入时间 |
| `is_nap` | | 布尔 | FD-37 白天补觉段，缺省 `false` |

**哨兵值（DR-02）**：数值不可用时写 `"unsupported"`（机型不支持/未上报）或 `"parse_error"`（解析失败），
**禁止**用 `0` / `-1` / `""` 冒充。CSV 空单元格会按 `unsupported` 收敛，并在报告里计数，绝不写 0。

**`spo2_samples` 的「无样本 ≠ 0」（DATA-02）**：该列缺省表示文件没有提供原始血氧分钟样本，
落库为 `null`，对应整夜 `spo2LowMinutes=null`（不出低氧分钟结论），**不得写成 0**；
只有样本存在且全部 ≥ 阈值时，才允许得出真实的 `0` 分钟。聚合字段 `spo2_avg/spo2_min` 不能反推分钟数。

### 2.2 JSON

```json
{
  "_notice": "示例数据，待审核",
  "device": { "sn": "SIM-001", "model": "SIM-100", "firmware": "1.4.2" },
  "segments": [
    {
      "device_sn": "SIM-001",
      "model": "SIM-100",
      "firmware": "1.4.2",
      "night_date": "2026-03-02",
      "segment_no": 1,
      "start_ts": "2026-03-02T14:30:00.000Z",
      "end_ts": "2026-03-02T17:00:00.000Z",
      "usage_minutes": 150,
      "event_index": 4.1,
      "leak_p95": 16.8,
      "pressure_avg": 10.1,
      "mode": "APAP",
      "alarm_codes": [],
      "position": { "supine": 0.6, "lateral": 0.4, "prone": 0.1, "upright": 0 },
      "data_completeness": 1,
      "clock_drift_seconds": -12,
      "source_channel": "cloud",
      "ingested_at": "2026-03-02T17:30:00.000Z",
      "is_nap": false
    }
  ]
}
```

也支持顶层直接是数组。`_notice` 会原样回显在 CLI 报告里，便于审核标注。

### 2.3 CSV

```csv
# 示例数据，待审核
device_sn,model,firmware,night_date,segment_no,start_ts,end_ts,usage_minutes,event_index,leak_median,leak_p95,pressure_avg,pressure_p95,mode,alarm_codes,spo2_avg,spo2_min,hr_avg,position,data_completeness,clock_drift_seconds,source_channel,ingested_at,is_nap
SIM-001,SIM-100,1.4.2,2026-03-02,1,2026-03-02T14:30:00.000Z,2026-03-02T17:00:00.000Z,150,4.1,11.2,16.8,10.1,12.2,APAP,A1|A2,95.2,90.1,62,"{""supine"":0.6,""lateral"":0.4,""prone"":0.1,""upright"":0}",1,-12,cloud,2026-03-02T17:30:00.000Z,false
```

约定：`#` 开头为注释行（第一条注释会作为「文件标注」回显）；`alarm_codes` 用 `|` 分隔；
`position` 用 JSON 字符串；字段顺序不敏感，按表头映射。

## 3. 逐行校验

| 代码 | 触发条件 | 处理 |
| --- | --- | --- |
| `MISSING_FIELD` | 缺 `device_sn/model/night_date/segment_no/start_ts/end_ts/data_completeness/clock_drift_seconds` | 该行不入库 |
| `INVALID_NUMBER` | 数值列出现非数字（非哨兵）文本 | 该行不入库 |
| `OUT_OF_RANGE` | `segment_no < 1`、`data_completeness ∉ [0,1]`、`usage_minutes < 0` | 该行不入库 |
| `INVALID_TIME` / `INVALID_TIME_RANGE` | 时间无法解析或 `end_ts <= start_ts` | 该行不入库 |
| `INVALID_NIGHT_DATE` | 非 `YYYY-MM-DD` 或非真实日期 | 该行不入库 |
| `VALUE_INCONSISTENT` | `usage_minutes` 超过段时长 + 容差（5%，不少于 5 分钟） | 该行不入库 |
| `INVALID_ALARMS` / `INVALID_POSITION` / `INVALID_BOOLEAN` | 结构不合法 | 该行不入库 |
| `INVALID_SPO2_SAMPLES` | `spo2_samples` 不是数组 / 缺 `at` / 时间非法 | 该行不入库 |
| `DUPLICATE_SEGMENT` | 文件内同一幂等键出现两次 | 保留首个，后续行报错 |

策略：**默认有错就不写库**（避免半份数据进入治疗夜口径），确认可接受后用 `--skip-errors` 只导入通过校验的段，
但退出码仍为 1，便于流水线感知。

## 4. DQ 分档

落库前按 `src/lib/rules/quality.ts` 对**整夜**评估 A/B/C/D，理由写入 `quality_reasons`：

- 治疗夜段（`is_nap=false`）单独评估；
- 补觉段（`is_nap=true`）单独评估，短补觉不会把治疗夜拖成「样本不足」；
- 现有规则覆盖：时钟漂移 > 120s、样本 < 120 分钟、关键字段缺失、解析失败、时序非法、完整度 < 0.6、数值不自洽。
- DATA-02 补充：`spo2_samples` 中任一原始样本为 `parse_error` 时，即使 `spo2_avg/spo2_min` 干净，整夜同样按解析失败降 D；
  该夜 `spo2LowMinutes='parse_error'`，不出数值与分档，避免少算被当成正常。

样例 30 夜的实际分布：`A=26 / B=1 / C=1 / D=2`（B=机型不支持夜，C=样本不足夜，D=脏数据夜）。

## 5. 幂等与重复导入

导入单元是「设备 + 治疗夜」，**整夜替换**：

| 库内状态 | 行为 | 报告 |
| --- | --- | --- |
| 该夜无数据 | 插入 | `新增` |
| 该夜有数据且逐段签名一致 | 不写库 | `跳过`（`ingested_at` 不参与比较） |
| 该夜有数据但内容不同 | 事务内先删该夜再插入 | `替换` |

选择整夜替换而不是逐段 upsert：设备补传/重算会改变段数与段序号，逐段 upsert 会残留旧段，
导致同一夜被重复计入治疗夜口径。替换范围严格限定在 `(device_sn, night_date)`，事务失败整体回滚。

跨格式同样幂等：先导 JSON 再导同内容 CSV，第二遍全部 `跳过`。

## 6. 报告样例

```
[import] 文件：samples/telemetry/30-nights.json（JSON）
[import] 文件标注：示例数据，待审核：字段格式与 telemetry_segments 对齐，数值由确定性模拟器生成，非真实患者数据
[import] 解析：87 段；空单元格按 unsupported 收敛 0 处
[import] 目标库：pglite；设备 SIM-001（用户 u-seed-1）

── 逐夜结论 ──
新增  2026-03-02  3 段  DQ A
…
── 汇总 ──
新增 30 夜 / 替换 0 夜 / 跳过 0 夜；写入 87 段，未变 0 段
DQ 分布：{"A":26,"B":1,"C":1,"D":2}（判定沿用 rules/quality）
```

## 7. 样例数据

- 路径：`samples/telemetry/30-nights.json`、`samples/telemetry/30-nights.csv`（同一份数据的两种格式）
- 规模：30 个治疗夜（2026-02-10 ~ 2026-03-11）+ 1 段白天补觉，共 87 段
- 配方：21 正常 / 3 漏气 / 2 断连 / 2 补传 / 2 脏数据 / 1 样本不足 / 1 机型不支持（含 `unsupported`、
  `parse_error`、时钟漂移 360s、数值不自洽）
- 生成方式：由 `src/lib/telemetry/simulator.ts` 确定性模拟器生成后落成 snake_case 真实格式；
  仅把 `usage_minutes` 夹到不超过段时长（消除模拟器 ±5% 抖动造成的自相矛盾）
- 标注：JSON 顶层 `_notice`、CSV 首行注释，均为「示例数据，待审核」

## 8. 限制

- 一次导入只允许一个 `device_sn`（MVP 单用户模型）；多设备需拆文件分别导入。
- `mode` 无法识别的取值统一落 `unknown`（不报错），避免厂商枚举差异阻断导入。
- 时间必须带时区；不带偏移的本地时间会按服务器时区解释，可能跨夜。
- 导入只写 `telemetry_segments`，并按需补建用户/设备档案；不写 `nights` 聚合表（与种子行为一致）。
- 本阶段不接真实 LLM，也不改变任何判定语义；导入完成后走既有报告与场景链路验证。
- **P1-2 读取收敛（RE-02 已处理）**：晨间摘要先取近 14 夜日期再按夜界裁剪段行，对话取数只取近 7 夜；
  仅目标夜 / 最新夜解析 `spo2_samples`，窗口内其余夜不解析原始样本。
  未解析样本的夜按库内持久化的 `quality` / `quality_reasons` 参与 DQ 与样本晚数统计，
  样本级解析失败仍为 D、不进入 `sampleNights`（不得因读取收敛把 D 变 A）。
  列级裁剪未做：DQ 与指标计算需要全部聚合列。其余按行 `select *` 的路由（周报 / 指标 / 溯源 / 复诊）
  仍由各自任务评估，不在 RE-02 范围。
