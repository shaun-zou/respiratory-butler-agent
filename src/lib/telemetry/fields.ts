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
