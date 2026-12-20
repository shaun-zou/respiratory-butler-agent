/**
 * 遥测文件解析与逐行校验（阶段 3：真实格式导入）。
 *
 * 支持 JSON / CSV 两种真实上报格式，字段名与 telemetry_segments 列名对齐（snake_case），
 * 便于「设备云导出 → 导入」直连，不需要中间转换脚本。
 *
 * 硬规则（DR-02）：数值不可用必须写 "unsupported" / "parse_error"，禁止用 0 冒充；
 * CSV 空单元格按 unsupported 收敛并在报告中计数，绝不写成 0。
 *
 * 本模块是纯逻辑，不依赖数据库；落库与幂等由 lib/db/telemetry-import.ts 负责。
 */

import {
  PARSE_ERROR,
  UNSUPPORTED,
  type DeviceMode,
  type Maybe,
  type PositionShare,
  type SourceChannel,
  type Spo2Sample,
  type TelemetrySegment,
} from '@/lib/telemetry/fields'
import { segmentKey } from '@/lib/telemetry/fields'

export const IMPORT_FORMATS = ['json', 'csv'] as const
export type ImportFormat = (typeof IMPORT_FORMATS)[number]

export interface ImportRowError {
  /** 行号（CSV 为文件物理行号，JSON 为 segments 数组下标 + 1） */
  row: number
  code: string
  message: string
}

export interface ParsedTelemetry {
  format: ImportFormat
  segments: TelemetrySegment[]
  errors: ImportRowError[]
  /** 空单元格按 unsupported 收敛的次数（透明计数，便于审核） */
  unavailableCells: number
  /** 文件中出现但被忽略的顶层字段（如 _notice 标注） */
  ignoredMeta: string[]
  /** 文件自带的标注（如「示例数据，待审核」），CLI 原样回显 */
  notice: string | null
}

const NUMERIC_FIELDS = [
  'usage_minutes',
  'event_index',
  'leak_median',
  'leak_p95',
  'pressure_avg',
  'pressure_p95',
  'spo2_avg',
  'spo2_min',
  'hr_avg',
] as const

const MODES: ReadonlyArray<DeviceMode> = ['CPAP', 'APAP', 'BiPAP', 'ASV', 'unknown']
const CHANNELS: ReadonlyArray<SourceChannel> = ['cloud', 'ble', 'file']

function fail(errors: ImportRowError[], row: number, code: string, message: string): null {
  errors.push({ row, code, message })
  return null
}

function isBlank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '')
}

function parseMaybeNumber(
  raw: unknown,
  rowNo: number,
  field: string,
  errors: ImportRowError[],
  onBlank: () => void,
): Maybe<number> {
  if (isBlank(raw)) {
    onBlank()
    return UNSUPPORTED
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return fail(errors, rowNo, 'INVALID_NUMBER', `${field} 不是有限数值`)
    return raw
  }
  const text = String(raw).trim()
  if (text === UNSUPPORTED || text === PARSE_ERROR) return text
  const n = Number(text)
  if (!Number.isFinite(n)) {
    return fail(errors, rowNo, 'INVALID_NUMBER', `${field} 无法解析为数值："${text}"`)
  }
  return n
}

function parseRequiredNumber(
  raw: unknown,
  rowNo: number,
  field: string,
  errors: ImportRowError[],
  opts: { min?: number; max?: number } = {},
): number | null {
  if (isBlank(raw)) return fail(errors, rowNo, 'MISSING_FIELD', `缺少必填字段 ${field}`)
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
  if (!Number.isFinite(n)) return fail(errors, rowNo, 'INVALID_NUMBER', `${field} 无法解析为数值`)
  if (opts.min !== undefined && n < opts.min) {
    return fail(errors, rowNo, 'OUT_OF_RANGE', `${field}=${n} 小于下限 ${opts.min}`)
  }
  if (opts.max !== undefined && n > opts.max) {
    return fail(errors, rowNo, 'OUT_OF_RANGE', `${field}=${n} 超过上限 ${opts.max}`)
  }
  return n
}

function parseTimestamp(
  raw: unknown,
  rowNo: number,
  field: string,
  errors: ImportRowError[],
): Date | null {
  if (isBlank(raw)) return fail(errors, rowNo, 'MISSING_FIELD', `缺少必填字段 ${field}`)
  const d = new Date(String(raw))
  if (Number.isNaN(d.getTime())) {
    return fail(errors, rowNo, 'INVALID_TIME', `${field} 不是合法 ISO8601 时间："${String(raw)}"`)
  }
  return d
}

function parseAlarmCodes(raw: unknown, rowNo: number, errors: ImportRowError[]): string[] | null {
  if (isBlank(raw)) return []
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean)
  const text = String(raw).trim()
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (!Array.isArray(parsed)) return fail(errors, rowNo, 'INVALID_ALARMS', 'alarm_codes 不是数组')
      return parsed.map((x) => String(x).trim()).filter(Boolean)
    } catch {
      return fail(errors, rowNo, 'INVALID_ALARMS', 'alarm_codes JSON 无法解析')
    }
  }
  // CSV 约定：竖线分隔
  return text
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean)
}

function parsePosition(raw: unknown, rowNo: number, errors: ImportRowError[]): Maybe<PositionShare> | null {
  if (isBlank(raw)) return UNSUPPORTED
  const text = typeof raw === 'object' ? raw : String(raw).trim()
  if (text === UNSUPPORTED || text === PARSE_ERROR) return text
  let obj: unknown = text
  if (typeof text === 'string') {
    try {
      obj = JSON.parse(text)
    } catch {
      return fail(errors, rowNo, 'INVALID_POSITION', 'position 既不是 unsupported 也不是合法 JSON')
    }
  }
  if (typeof obj !== 'object' || obj === null) {
    return fail(errors, rowNo, 'INVALID_POSITION', 'position 必须是体位占比对象')
  }
  const src = obj as Record<string, unknown>
  const out: PositionShare = { supine: 0, lateral: 0, prone: 0, upright: 0 }
  for (const key of ['supine', 'lateral', 'prone', 'upright'] as const) {
    const v = src[key]
    if (v === undefined || v === null) continue
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      return fail(errors, rowNo, 'INVALID_POSITION', `position.${key}=${String(v)} 不在 0–1`)
    }
    out[key] = n
  }
  return out
}

/**
 * DATA-02 原始血氧分钟样本（可选字段）。
 * JSON 可直接给数组，CSV 用 JSON 字符串；缺省表示未提供原始样本，交由推导层写 null。
 */
function parseSpo2SamplesField(
  raw: unknown,
  rowNo: number,
  errors: ImportRowError[],
): Spo2Sample[] | undefined {
  if (isBlank(raw)) return undefined
  let arr: unknown = raw
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw)
    } catch {
      fail(errors, rowNo, 'INVALID_SPO2_SAMPLES', 'spo2_samples 不是合法 JSON')
      return undefined
    }
  }
  if (!Array.isArray(arr)) {
    fail(errors, rowNo, 'INVALID_SPO2_SAMPLES', 'spo2_samples 必须是数组')
    return undefined
  }
  const out: Spo2Sample[] = []
  for (const item of arr) {
    if (!item || typeof item !== 'object') {
      fail(errors, rowNo, 'INVALID_SPO2_SAMPLES', 'spo2_samples 元素必须是对象')
      return undefined
    }
    const row = item as Record<string, unknown>
    const at = new Date(String(row.at))
    if (Number.isNaN(at.getTime())) {
      fail(errors, rowNo, 'INVALID_SPO2_SAMPLES', `spo2_samples.at 不是合法时间："${String(row.at)}"`)
      return undefined
    }
    const spo2 = parseMaybeNumber(row.spo2, rowNo, 'spo2_samples.spo2', errors, () => {})
    if (spo2 === null) return undefined
    out.push({ at, spo2 })
  }
  return out.length > 0 ? out : undefined
}

function parseBoolean(raw: unknown, rowNo: number, field: string, errors: ImportRowError[]): boolean {  if (isBlank(raw)) return false
  if (typeof raw === 'boolean') return raw
  const text = String(raw).trim().toLowerCase()
  if (['true', '1', 'y', 'yes', '是'].includes(text)) return true
  if (['false', '0', 'n', 'no', '否'].includes(text)) return false
  return fail(errors, rowNo, 'INVALID_BOOLEAN', `${field} 不是布尔值："${String(raw)}"`) ?? false
}

function parseNightDate(raw: unknown, rowNo: number, errors: ImportRowError[]): string | null {
  if (isBlank(raw)) return fail(errors, rowNo, 'MISSING_FIELD', '缺少必填字段 night_date')
  const text = String(raw).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return fail(errors, rowNo, 'INVALID_NIGHT_DATE', `night_date 必须是 YYYY-MM-DD："${text}"`)
  }
  const d = new Date(`${text}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text) {
    return fail(errors, rowNo, 'INVALID_NIGHT_DATE', `night_date 不是真实日期："${text}"`)
  }
  return text
}

function parseMode(raw: unknown): DeviceMode {
  if (isBlank(raw)) return 'unknown'
  const text = String(raw).trim().toUpperCase()
  return (MODES as readonly string[]).includes(text) ? (text as DeviceMode) : 'unknown'
}

function parseChannel(raw: unknown): SourceChannel {
  if (isBlank(raw)) return 'file'
  const text = String(raw).trim().toLowerCase()
  return (CHANNELS as readonly string[]).includes(text) ? (text as SourceChannel) : 'file'
}

/**
 * 单行归一化：字段名对齐 telemetry_segments 列名。
 *
 * 返回 null 表示该行不可导入（错误已写入 errors），调用方不得把半成品写库。
 */
export function normaliseTelemetryRow(
  raw: Record<string, unknown>,
  rowNo: number,
  errors: ImportRowError[],
): { segment: TelemetrySegment | null; unavailableCells: number } {
  let unavailableCells = 0
  const onBlank = () => {
    unavailableCells += 1
  }

  const deviceSn = isBlank(raw.device_sn) ? null : String(raw.device_sn).trim()
  if (!deviceSn) fail(errors, rowNo, 'MISSING_FIELD', '缺少必填字段 device_sn')

  const model = isBlank(raw.model) ? null : String(raw.model).trim()
  if (!model) fail(errors, rowNo, 'MISSING_FIELD', '缺少必填字段 model')

  const firmware = isBlank(raw.firmware) ? 'unknown' : String(raw.firmware).trim()
  const nightDate = parseNightDate(raw.night_date, rowNo, errors)
  const segmentNo = parseRequiredNumber(raw.segment_no, rowNo, 'segment_no', errors, { min: 1 })
  const startTs = parseTimestamp(raw.start_ts, rowNo, 'start_ts', errors)
  const endTs = parseTimestamp(raw.end_ts, rowNo, 'end_ts', errors)
  if (startTs && endTs && endTs.getTime() <= startTs.getTime()) {
    fail(errors, rowNo, 'INVALID_TIME_RANGE', 'end_ts 必须晚于 start_ts')
  }

  const usageMinutes = parseMaybeNumber(raw.usage_minutes, rowNo, 'usage_minutes', errors, onBlank)
  const durationMinutes = startTs && endTs ? Math.round((endTs.getTime() - startTs.getTime()) / 60000) : null
  if (typeof usageMinutes === 'number' && durationMinutes !== null) {
    // 允许 5%（不少于 5 分钟）的口径差：设备侧取整、时钟漂移都会让「有效时长」略超墙钟时长
    const tolerance = Math.max(5, Math.round(durationMinutes * 0.05))
    if (usageMinutes < 0) {
      fail(errors, rowNo, 'OUT_OF_RANGE', `usage_minutes=${usageMinutes} 为负`)
    } else if (usageMinutes > durationMinutes + tolerance) {
      fail(
        errors,
        rowNo,
        'VALUE_INCONSISTENT',
        `usage_minutes=${usageMinutes} 超过段时长 ${durationMinutes} 分钟（容差 ${tolerance}）`,
      )
    }
  }

  const eventIndex = parseMaybeNumber(raw.event_index, rowNo, 'event_index', errors, onBlank)
  const leakMedian = parseMaybeNumber(raw.leak_median, rowNo, 'leak_median', errors, onBlank)
  const leakP95 = parseMaybeNumber(raw.leak_p95, rowNo, 'leak_p95', errors, onBlank)
  const pressureAvg = parseMaybeNumber(raw.pressure_avg, rowNo, 'pressure_avg', errors, onBlank)
  const pressureP95 = parseMaybeNumber(raw.pressure_p95, rowNo, 'pressure_p95', errors, onBlank)
  const spo2Avg = parseMaybeNumber(raw.spo2_avg, rowNo, 'spo2_avg', errors, onBlank)
  const spo2Min = parseMaybeNumber(raw.spo2_min, rowNo, 'spo2_min', errors, onBlank)
  const spo2Samples = parseSpo2SamplesField(raw.spo2_samples, rowNo, errors)
  const hrAvg = parseMaybeNumber(raw.hr_avg, rowNo, 'hr_avg', errors, onBlank)

  const alarmCodes = parseAlarmCodes(raw.alarm_codes, rowNo, errors)
  const position = parsePosition(raw.position, rowNo, errors)
  const dataCompleteness = parseRequiredNumber(raw.data_completeness, rowNo, 'data_completeness', errors, {
    min: 0,
    max: 1,
  })
  const clockDriftSeconds = parseRequiredNumber(
    raw.clock_drift_seconds,
    rowNo,
    'clock_drift_seconds',
    errors,
  )
  const isNapRaw = raw.is_nap
  const isNap = parseBoolean(isNapRaw, rowNo, 'is_nap', errors)
  const ingestedAtRaw = raw.ingested_at
  const ingestedAt = isBlank(ingestedAtRaw) ? new Date() : new Date(String(ingestedAtRaw))

  if (errors.some((e) => e.row === rowNo)) {
    return { segment: null, unavailableCells }
  }

  return {
    segment: {
      deviceSn: deviceSn as string,
      model: model as string,
      firmware,
      nightDate: nightDate as string,
      segmentNo: segmentNo as number,
      startTs: startTs as Date,
      endTs: endTs as Date,
      usageMinutes,
      eventIndex,
      leakMedian,
      leakP95,
      pressureAvg,
      pressureP95,
      mode: parseMode(raw.mode),
      alarmCodes: alarmCodes as string[],
      spo2Avg,
      spo2Min,
      spo2Samples,
      hrAvg,
      position: position as Maybe<PositionShare>,
      dataCompleteness: dataCompleteness as number,
      clockDriftSeconds: clockDriftSeconds as number,
      sourceChannel: parseChannel(raw.source_channel),
      ingestedAt,
      isNap,
    },
    unavailableCells,
  }
}

/** 极简 CSV 解析：支持引号包裹、双引号转义、CRLF；# 开头为注释行 */
export function parseCsv(text: string): {
  header: string[]
  rows: Array<{ row: number; values: Record<string, string> }>
  comments: string[]
} {
  const records: Array<{ row: number; cells: string[] }> = []
  let cells: string[] = []
  let cell = ''
  let inQuotes = false
  let line = 1
  let recordLine = 1

  const pushCell = () => {
    cells.push(cell)
    cell = ''
  }
  const pushRecord = () => {
    pushCell()
    const nonEmpty = cells.some((c) => c.trim() !== '')
    if (nonEmpty) records.push({ row: recordLine, cells })
    cells = []
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\n') line++
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      pushCell()
    } else if (ch === '\n') {
      pushRecord()
      line++
      recordLine = line
    } else if (ch === '\r') {
      // 忽略 CR
    } else {
      cell += ch
    }
  }
  if (cell !== '' || cells.length > 0) pushRecord()

  // 注释行（# 开头）与空行跳过；注释可标注「示例数据，待审核」
  const comments: string[] = []
  const dataRecords = records.filter((r) => {
    const first = (r.cells[0] ?? '').trim()
    if (first.startsWith('#')) {
      comments.push(first.replace(/^#+\s*/, ''))
      return false
    }
    return first !== ''
  })
  const headerRecord = dataRecords.shift()
  if (!headerRecord) throw new Error('CSV 缺少表头行')
  const header = headerRecord.cells.map((h) => h.trim())
  if (header.some((h) => h === '')) throw new Error('CSV 表头存在空列名')

  return {
    header,
    rows: dataRecords.map((r) => {
      const values: Record<string, string> = {}
      header.forEach((name, idx) => {
        values[name] = r.cells[idx] ?? ''
      })
      return { row: r.row, values }
    }),
    comments,
  }
}

/** 解析 JSON：支持数组或 { segments: [...] } 两种真实导出形态 */
export function parseJsonTelemetry(text: string): {
  rows: Array<{ row: number; values: Record<string, unknown> }>
  ignoredMeta: string[]
  notice: string | null
} {
  const parsed: unknown = JSON.parse(text)
  if (Array.isArray(parsed)) {
    return {
      rows: parsed.map((v, i) => ({ row: i + 1, values: v as Record<string, unknown> })),
      ignoredMeta: [],
      notice: null,
    }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('JSON 顶层必须是数组或包含 segments 数组的对象')
  }
  const obj = parsed as Record<string, unknown>
  const segments = obj.segments
  if (!Array.isArray(segments)) {
    throw new Error('JSON 对象缺少 segments 数组')
  }
  const ignoredMeta = Object.keys(obj).filter((k) => k !== 'segments' && k !== 'device' && k !== '_notice')
  const notice = typeof obj._notice === 'string' ? obj._notice : null
  return {
    rows: segments.map((v, i) => ({ row: i + 1, values: v as Record<string, unknown> })),
    ignoredMeta,
    notice,
  }
}

/**
 * 解析整份文件：逐行校验 + 文件内重复段检测。
 *
 * 文件内同一幂等键出现两次视为错误（不静默取舍），交由上游清洗后重导。
 */
export function parseTelemetryFile(content: string, format: ImportFormat): ParsedTelemetry {
  const errors: ImportRowError[] = []
  const segments: TelemetrySegment[] = []
  let unavailableCells = 0
  let ignoredMeta: string[] = []
  let notice: string | null = null

  let rows: Array<{ row: number; values: Record<string, unknown> }>
  if (format === 'json') {
    const parsed = parseJsonTelemetry(content)
    ignoredMeta = parsed.ignoredMeta
    notice = parsed.notice
    rows = parsed.rows
  } else {
    const parsed = parseCsv(content)
    notice = parsed.comments[0] ?? null
    rows = parsed.rows.map((r) => ({ row: r.row, values: r.values }))
  }

  const seen = new Map<string, number>()
  for (const { row, values } of rows) {
    const { segment, unavailableCells: blanks } = normaliseTelemetryRow(values, row, errors)
    unavailableCells += blanks
    if (!segment) continue
    const key = segmentKey(segment)
    const prev = seen.get(key)
    if (prev !== undefined) {
      errors.push({
        row,
        code: 'DUPLICATE_SEGMENT',
        message: `与第 ${prev} 行幂等键重复：${key}`,
      })
      continue
    }
    seen.set(key, row)
    segments.push(segment)
  }

  return { format, segments, errors, unavailableCells, ignoredMeta, notice }
}
