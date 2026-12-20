/**
 * 遥测字段字典（修订稿 §10.7 A 组，FD-01 ~ FD-21）。
 *
 * 硬规则（DR-02）：字段不可用时写 "unsupported"，禁止用 0 / -1 / "" 冒充。
 */

export type DeviceMode = 'CPAP' | 'APAP' | 'BiPAP' | 'ASV' | 'unknown'
export type SourceChannel = 'cloud' | 'ble' | 'file'

/** 字段不可用的唯一表示 */
export const UNSUPPORTED = 'unsupported' as const
/** 解析失败 */
export const PARSE_ERROR = 'parse_error' as const

export type Maybe<T> = T | typeof UNSUPPORTED | typeof PARSE_ERROR | null

export function isUnavailable(v: unknown): boolean {
  return v === UNSUPPORTED || v === PARSE_ERROR || v === null || v === undefined
}

export function isParseError(v: unknown): boolean {
  return v === PARSE_ERROR
}

/** 把库里读出的 jsonb 值收敛为 Maybe<number>：只有两个哨兵字符串算合法字符串 */
export function toMaybeNumber(v: unknown): Maybe<number> {
  if (typeof v === 'number') return v
  if (v === UNSUPPORTED || v === PARSE_ERROR) return v
  return null
}

/**
 * DATA-02 原始血氧分钟样本（FD-15 的原始粒度补充）。
 *
 * 设备侧可能只上报 spo2_avg / spo2_min 聚合值；需要判定「低于阈值累计分钟」时，
 * 必须使用原始分钟样本推导，不得用聚合值反推或按 0 计。
 * 单个样本代表 1 分钟，缺失用 unsupported / parse_error 哨兵表示。
 */
export interface Spo2Sample {
  /** 采样时刻（分钟粒度） */
  at: Date
  /** 血氧饱和度（%）；不可用时保留哨兵，不写 0 */
  spo2: Maybe<number>
}

/** 落库形态：时间戳按 ISO 字符串存 jsonb，读取时再转 Date */
export interface Spo2SampleRow {
  at: string
  spo2: number | string | null
}

/** 原始样本 → 落库 jsonb 值；无样本时写 null（不是空数组，避免与「测了 0 分钟」混淆） */
export function serializeSpo2Samples(samples: Spo2Sample[] | null | undefined): Spo2SampleRow[] | null {
  if (!samples || samples.length === 0) return null
  return samples.map((s) => ({ at: s.at.toISOString(), spo2: s.spo2 }))
}

/** 库内 jsonb → 原始样本；非数组或全部非法时返回 undefined */
// P1-2（RE-02 已收口）：读取侧只对目标夜 / 最新夜解析原始样本；
// 窗口内其余夜改用落库时持久化的 quality / quality_reasons 参与 DQ，不再全量解析。
export function parseSpo2Samples(raw: unknown): Spo2Sample[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: Spo2Sample[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const at = new Date(String(row.at))
    if (Number.isNaN(at.getTime())) continue
    out.push({ at, spo2: toMaybeNumber(row.spo2) })
  }
  return out.length > 0 ? out : undefined
}

/** FD-17 体位：各体位时长占比 */
export interface PositionShare {
  supine: number
  lateral: number
  prone: number
  upright: number
}

export interface TelemetrySegment {
  /** FD-01 */
  deviceSn: string
  /** FD-02 */
  model: string
  /** FD-03 */
  firmware: string | 'unknown'
  /** FD-04 治疗夜标识（按 DR-04 归夜后的日期） */
  nightDate: string
  /** FD-05 段序号，幂等键组成部分 */
  segmentNo: number
  /** FD-06 */
  startTs: Date
  endTs: Date
  /** FD-07 有效运行时长（分钟） */
  usageMinutes: Maybe<number>
  /** FD-08 呼吸事件指数（次/小时） */
  eventIndex: Maybe<number>
  /** FD-09 */
  leakMedian: Maybe<number>
  /** FD-10 */
  leakP95: Maybe<number>
  /** FD-11 */
  pressureAvg: Maybe<number>
  /** FD-12 */
  pressureP95: Maybe<number>
  /** FD-13 */
  mode: DeviceMode
  /** FD-14 空数组 = 无报警，与「未上报」严格区分 */
  alarmCodes: string[]
  /** FD-15 */
  spo2Avg: Maybe<number>
  spo2Min: Maybe<number>
  /**
   * DATA-02 原始血氧分钟样本。
   * 机型无血氧能力时由机型能力矩阵置空（配合 spo2Avg/spo2Min=unsupported），不写空数组冒充已测。
   */
  spo2Samples?: Spo2Sample[]
  /** FD-16 */
  hrAvg: Maybe<number>
  /** FD-17 */
  position: Maybe<PositionShare>
  /** FD-18 0–1 */
  dataCompleteness: number
  /** FD-19 秒；>120s 进质量层拦截 */
  clockDriftSeconds: number
  /** FD-20 */
  sourceChannel: SourceChannel
  /** FD-21 */
  ingestedAt: Date
  /**
   * FD-37 白天补觉段。
   * 补觉与治疗夜共用 night_date 标识（都是自然日），因此必须纳入幂等键，
   * 否则同一日期的补觉段会与当晚治疗夜的第 1 段撞键。
   */
  isNap?: boolean
  /**
   * 落库时持久化的夜级 DQ（同一夜的段共用）。读取侧不加载 spo2_samples 时，
   * 用它保留样本级解析失败等结论（P1-2 / RE-02）。
   */
  persistedQuality?: 'A' | 'B' | 'C' | 'D'
  persistedQualityReasons?: Array<{ code: string; detail: string }>
}

/**
 * 幂等键（DR-08）：设备序列号 + 治疗夜 + 数据段序号。
 *
 * 在 DR-08 的三元键基础上追加 isNap：补觉（12:00–20:00）与治疗夜（20:00–次日 12:00）
 * 共用同一个 night_date 标识，不加这一位两者会撞键。
 */
export function segmentKey(
  s: Pick<TelemetrySegment, 'deviceSn' | 'nightDate' | 'segmentNo'> & { isNap?: boolean },
): string {
  return `${s.deviceSn}|${s.nightDate}|${s.segmentNo}|${s.isNap ? 'nap' : 'night'}`
}
