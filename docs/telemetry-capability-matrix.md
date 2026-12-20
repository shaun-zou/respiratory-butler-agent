# 遥测能力矩阵与 DR-01~08 验收口径（模拟版）

> 状态：**模拟能力矩阵，待产品/设备侧确认**。真实厂商字段字典与机型能力矩阵尚未收到，
> 本文件只覆盖现有模拟机型，不代表任何真实品牌、型号或固件能力。

## 1. 模拟能力矩阵

| 机型 | 漏气 | 血氧 | 体位 | 压力 | 说明 |
|---|---|---|---|---|---|
| `SIM-100` | 支持 | 支持 | 支持 | 支持 | 种子默认全量机型 |
| `SIM-LITE` | `unsupported` | 支持 | `unsupported` | 支持 | 漏气/体位不上报 |
| `SIM-BASIC` | `unsupported` | `unsupported` | `unsupported` | `unsupported` | 仅时长与事件 |

约束：

- 能力为 `false` 的字段一律写 `"unsupported"`，禁止用 `0` / `-1` / `""` 冒充。
- 漏气关闭 → `leakMedian` / `leakP95` 均为 `unsupported`。
- 血氧关闭 → `spo2Avg` / `spo2Min` / `hrAvg` 均为 `unsupported`，`spo2Samples` 不落原始样本；
  整夜 `spo2LowMinutes='unsupported'`，不写 0、不推测（DATA-02）。
- 血氧支持但没有提供 `spo2_samples` → 落库 `null`，整夜 `spo2LowMinutes=null`；**无样本 ≠ 0 分钟**，
  只有样本存在且全部 ≥ 88% 才得出真实 0（DATA-02）。
- 压力关闭 → `pressureAvg` / `pressureP95` 均为 `unsupported`。
- 体位关闭 → `position` 为 `unsupported`。
- 页面不显示推测值；已有指标卡在缺失时显示「无有效数据 / 未上报」，不显示 0。

## 2. 需要产品确认的假设

1. `SIM-100` / `SIM-LITE` / `SIM-BASIC` 只是模拟机型，不能映射到真实品牌或固件。
2. 血氧能力关闭时，是否应同时关闭心率（当前实现按「同一血氧模块」处理）。
3. 未知机型当前回退为「全量能力」，避免把真实已上报字段误判为不支持；是否改为保守策略（全部 unsupported）需产品确认。
4. 「07:00 前可得」当前按治疗夜次日 07:00（Asia/Shanghai）计算，是否需要按用户时区逐人计算。
5. 验收集为同一治疗夜 100 台模拟设备（99 台正常、1 台迟到且 DQ-D），仅用于验证门槛可计算，不代表真实设备分布。

## 3. 验收口径

- 可得率 = 次日 07:00 前已入库的治疗夜数 ÷ 治疗夜总数，目标 ≥95%。
- DQ-A 占比 = DQ-A 治疗夜数 ÷ 治疗夜总数，目标 ≥98%。
- 六类异常夹具：DQ-C、DQ-D、补传冲突、样本不足、时钟漂移、幂等重复。
- 状态页：`/data-status`；接口：`GET /api/telemetry/readiness`、`POST /api/telemetry/ingest`。
