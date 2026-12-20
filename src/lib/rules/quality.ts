/**
 * 数据质量分级（DQ）与 7 类校验规则。
 *
 * 依据：DR-07（时钟漂移 >2 分钟标记可疑并在质量层拦截）、修订稿 §10.6 异常矩阵
 * （EX-03/04/05）、§10.6 末表（质量 × 结论/趋势/归因/画像写回权限）。
 *
 * 核心原则：缺失即沉默。C/D 级不出结论、不参与依从性统计、不写回画像。
 */

import type { DataQuality } from '@/lib/types'
import { PARSE_ERROR, UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

/** 不可信数据阈值（待确认 #47，配置项） */
export const QUALITY_THRESHOLDS = {
  /** 时钟漂移上限（秒），超过即标记可疑 */
  maxClockDriftSeconds: 120,
  /** 最小样本时长（分钟），不足不计算指数与环比 */
  minSampleMinutes: 120,
  /** 数据完整度下限，低于此值降为 B */
  minCompleteness: 0.6,
  /** 关键字段缺失累计达到该数量即降为 C */
  maxMissingKeyFields: 2,
} as const

export type QualityReasonCode =
  | 'CLOCK_DRIFT'
  | 'INSUFFICIENT_SAMPLE'
  | 'KEY_FIELD_MISSING'
  | 'PARSE_ERROR'
  | 'INVALID_TIME_RANGE'
  | 'LOW_COMPLETENESS'
  | 'VALUE_INCONSISTENT'
  /** 落库时已定级（读取侧未加载原始样本时沿用，P1-2 / RE-02） */
  | 'PERSISTED_QUALITY'

export interface QualityReason {
  code: QualityReasonCode
  /** 该原因导致的质量等级 */
  severity: DataQuality
  detail: string
}

export interface QualityAssessment {
  quality: DataQuality
  reasons: QualityReason[]
}

/** 质量等级严重序：D > C > B > A */
const SEVERITY_ORDER: Record<DataQuality, number> = { A: 1, B: 2, C: 3, D: 4 }

export function worstQuality(a: DataQuality, b: DataQuality): DataQuality {
  return SEVERITY_ORDER[a] >= SEVERITY_ORDER[b] ? a : b
}

/** 关键字段：缺任一项即影响结论 */
const KEY_FIELDS = ['usageMinutes', 'eventIndex', 'leakP95'] as const

function isMissing(v: unknown): boolean {
  return v === UNSUPPORTED || v === null || v === undefined
}

function isNumeric(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/** 规则 0：沿用落库时持久化的夜级 DQ（不重算、不重新解析原始样本） */
function checkPersistedQuality(segments: TelemetrySegment[]): QualityReason[] {
  const out: QualityReason[] = []
  for (const s of segments) {
    const persisted = s.persistedQuality
    // B 也沿用：读取侧未加载全部依据时，落库 B 不得被现场字段抬回 A（只降不升）
    if (persisted !== 'B' && persisted !== 'C' && persisted !== 'D') continue
    const codes = (s.persistedQualityReasons ?? []).map((r) => r.code)
    const suffix = codes.length > 0 ? `（${[...new Set(codes)].join('、')}）` : ''
    out.push({
      code: 'PERSISTED_QUALITY',
      severity: persisted,
      detail: `段 ${s.segmentNo} 落库 DQ 为 ${persisted}${suffix}`,
    })
  }
  return out
}

/** 规则 1：段时序非法（end <= start）→ D */
function checkTimeRange(segments: TelemetrySegment[]): QualityReason[] {
  const out: QualityReason[] = []
  for (const s of segments) {
    if (!(s.endTs instanceof Date) || !(s.startTs instanceof Date)) {
      out.push({ code: 'INVALID_TIME_RANGE', severity: 'D', detail: `段 ${s.segmentNo} 缺少起止时间` })
      continue
    }
    if (Number.isNaN(s.startTs.getTime()) || Number.isNaN(s.endTs.getTime())) {
      out.push({ code: 'INVALID_TIME_RANGE', severity: 'D', detail: `段 ${s.segmentNo} 时间无法解析` })
      continue
    }
    if (s.endTs.getTime() <= s.startTs.getTime()) {
      out.push({
        code: 'INVALID_TIME_RANGE',
        severity: 'D',
        detail: `段 ${s.segmentNo} 结束时间不晚于开始时间`,
      })
    }
  }
  return out
}

/** 规则 2：解析失败 → D（含原始血氧样本级解析失败，DATA-02） */
function checkParseError(segments: TelemetrySegment[]): QualityReason[] {
  const out: QualityReason[] = []
  for (const s of segments) {
    const fields = [
      s.usageMinutes,
      s.eventIndex,
      s.leakMedian,
      s.leakP95,
      s.pressureAvg,
      s.pressureP95,
      s.spo2Avg,
      s.spo2Min,
      s.hrAvg,
    ]
    const fieldParseError = fields.some((f) => f === PARSE_ERROR)
    // 聚合字段干净、仅原始血氧样本解析失败时同样按既有规则降 D：
    // 少算的分钟数不能静默变成「正常」，也不能由聚合值反推
    const sampleParseError = (s.spo2Samples ?? []).some((sample) => sample.spo2 === PARSE_ERROR)
    if (fieldParseError || sampleParseError) {
      const detail = sampleParseError
        ? `段 ${s.segmentNo} 原始血氧样本存在解析失败字段`
        : `段 ${s.segmentNo} 存在解析失败字段`
      out.push({ code: 'PARSE_ERROR', severity: 'D', detail })
    }
  }
  return out
}

/** 规则 3：时钟漂移超限 → C */
function checkClockDrift(segments: TelemetrySegment[]): QualityReason[] {
  const out: QualityReason[] = []
  for (const s of segments) {
    if (Math.abs(s.clockDriftSeconds) > QUALITY_THRESHOLDS.maxClockDriftSeconds) {
      out.push({
        code: 'CLOCK_DRIFT',
        severity: 'C',
        detail: `段 ${s.segmentNo} 时钟漂移 ${s.clockDriftSeconds}s，超过 ${QUALITY_THRESHOLDS.maxClockDriftSeconds}s`,
      })
    }
  }
  return out
}

/** 规则 4：样本时长不足 → C */
function checkSample(segments: TelemetrySegment[]): QualityReason[] {
  const total = segments.reduce((acc, s) => acc + (isNumeric(s.usageMinutes) ? s.usageMinutes : 0), 0)
  if (total < QUALITY_THRESHOLDS.minSampleMinutes) {
    return [
      {
        code: 'INSUFFICIENT_SAMPLE',
        severity: 'C',
        detail: `样本时长 ${total} 分钟，不足 ${QUALITY_THRESHOLDS.minSampleMinutes} 分钟`,
      },
    ]
  }
  return []
}

/** 规则 5：关键字段缺失 → B（累计 ≥2 项升 C） */
function checkKeyFields(segments: TelemetrySegment[]): QualityReason[] {
  const missing = new Set<string>()
  for (const s of segments) {
    for (const f of KEY_FIELDS) {
      if (isMissing(s[f])) missing.add(f)
    }
  }
  if (missing.size === 0) return []
  const severity: DataQuality =
    missing.size >= QUALITY_THRESHOLDS.maxMissingKeyFields ? 'C' : 'B'
  return [
    {
      code: 'KEY_FIELD_MISSING',
      severity,
      detail: `关键字段不可用：${[...missing].join('、')}`,
    },
  ]
}

/** 规则 6：数据完整度不足 → B */
function checkCompleteness(segments: TelemetrySegment[]): QualityReason[] {
  if (segments.length === 0) return []
  const avg = segments.reduce((acc, s) => acc + s.dataCompleteness, 0) / segments.length
  if (avg < QUALITY_THRESHOLDS.minCompleteness) {
    return [
      {
        code: 'LOW_COMPLETENESS',
        severity: 'B',
        detail: `平均完整度 ${avg.toFixed(2)}，低于 ${QUALITY_THRESHOLDS.minCompleteness}`,
      },
    ]
  }
  return []
}

/** 规则 7：数值自洽性冲突 → C */
function checkConsistency(segments: TelemetrySegment[]): QualityReason[] {
  const out: QualityReason[] = []
  for (const s of segments) {
    if (isNumeric(s.pressureAvg) && isNumeric(s.pressureP95) && s.pressureP95 < s.pressureAvg) {
      out.push({
        code: 'VALUE_INCONSISTENT',
        severity: 'C',
        detail: `段 ${s.segmentNo} 压力 95 分位小于平均值`,
      })
    }
    if (isNumeric(s.leakMedian) && isNumeric(s.leakP95) && s.leakP95 < s.leakMedian) {
      out.push({
        code: 'VALUE_INCONSISTENT',
        severity: 'C',
        detail: `段 ${s.segmentNo} 漏气 95 分位小于中位数`,
      })
    }
    if (isNumeric(s.spo2Avg) && isNumeric(s.spo2Min) && s.spo2Min > s.spo2Avg) {
      out.push({
        code: 'VALUE_INCONSISTENT',
        severity: 'C',
        detail: `段 ${s.segmentNo} 血氧最小值大于平均值`,
      })
    }
    if (isNumeric(s.eventIndex) && s.eventIndex < 0) {
      out.push({
        code: 'VALUE_INCONSISTENT',
        severity: 'C',
        detail: `段 ${s.segmentNo} 呼吸事件指数为负`,
      })
    }
  }
  return out
}

/** 无任何段 = 完全未上报 → D */
function checkEmpty(segments: TelemetrySegment[]): QualityReason[] {
  if (segments.length === 0) {
    return [{ code: 'KEY_FIELD_MISSING', severity: 'D', detail: '该夜无任何遥测段上报' }]
  }
  return []
}

/**
 * 对一组段（同一治疗夜）做质量分级。
 * 取所有原因中最严的一档。
 */
export function assessQuality(segments: TelemetrySegment[]): QualityAssessment {
  const reasons: QualityReason[] = [
    ...checkEmpty(segments),
    ...checkPersistedQuality(segments),
    ...checkTimeRange(segments),
    ...checkParseError(segments),
    ...checkClockDrift(segments),
    ...checkSample(segments),
    ...checkKeyFields(segments),
    ...checkCompleteness(segments),
    ...checkConsistency(segments),
  ]

  let quality: DataQuality = 'A'
  for (const r of reasons) {
    quality = worstQuality(quality, r.severity)
  }
  return { quality, reasons }
}

/** 下游行为权限（修订稿 §10.6 末表） */
export interface QualityPermissions {
  /** 允许出结论 */
  allowConclusion: boolean
  /** 允许出趋势 */
  allowTrend: boolean
  /** 允许归因 */
  allowAttribution: boolean
  /** 允许写回画像 */
  allowProfileWrite: boolean
  /** 结论是否必须标注样本 */
  mustAnnotateSample: boolean
}

export function qualityPermissions(q: DataQuality): QualityPermissions {
  switch (q) {
    case 'A':
      return {
        allowConclusion: true,
        allowTrend: true,
        allowAttribution: true,
        allowProfileWrite: true,
        mustAnnotateSample: false,
      }
    case 'B':
      return {
        allowConclusion: true,
        allowTrend: false,
        allowAttribution: false,
        allowProfileWrite: true,
        mustAnnotateSample: true,
      }
    case 'C':
    case 'D':
      return {
        allowConclusion: false,
        allowTrend: false,
        allowAttribution: false,
        allowProfileWrite: false,
        mustAnnotateSample: false,
      }
  }
}

/** C/D 级不参与依从性统计（AC-12） */
export function countsTowardAdherence(q: DataQuality): boolean {
  return q === 'A' || q === 'B'
}
