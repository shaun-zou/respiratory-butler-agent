/**
 * 遥测导入落库与幂等策略（阶段 3）。
 *
 * 幂等策略：以「设备 + 治疗夜」为导入单元做**整夜替换**。
 * - 该夜没有数据 → inserted
 * - 该夜已有数据且内容完全一致（逐段签名）→ skipped，不写库
 * - 该夜已有数据但内容不同 → replaced（同一事务内先删该夜再插入）
 *
 * 选择整夜替换而不是逐段 upsert：设备补传/重算会改变段数与段序号，
 * 逐段 upsert 会残留上一次的旧段，导致同一夜被重复计入治疗夜口径。
 * 替换严格限定在 (device_sn, night_date) 范围，且事务内完成，失败整体回滚。
 *
 * 质量分级沿用 rules/quality 的 A/B/C/D 判定，不另立口径。
 */

import { and, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { devices, telemetrySegments, users } from '@/lib/db/schema'
import { assessQuality } from '@/lib/rules/quality'
import { capabilitiesForModel } from '@/lib/telemetry/capability-matrix'
import { sortSegments } from '@/lib/telemetry/ingest'
import { UNSUPPORTED, serializeSpo2Samples, type TelemetrySegment } from '@/lib/telemetry/fields'
import type { DataQuality } from '@/lib/types'
import { SEED_USER_ID } from '@/lib/db/seed'

export interface NightImportOutcome {
  deviceSn: string
  nightDate: string
  segments: number
  quality: DataQuality
  reasons: string[]
  action: 'inserted' | 'replaced' | 'skipped'
}

export interface ImportSummary {
  deviceSn: string
  userId: string
  nights: NightImportOutcome[]
  segmentsWritten: number
  segmentsUnchanged: number
  qualityCounts: Record<string, number>
}

interface ImportDevice {
  sn: string
  model: string
  firmware: string
  /** 缺省挂到种子用户（MVP 单用户） */
  userId?: string
}

/** 导入设备兜底建档：同 SN 已存在则复用，不做覆盖 */
async function ensureImportDevice(db: Db, device: ImportDevice): Promise<string> {
  const userId = device.userId ?? SEED_USER_ID
  const userRows = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1)
  if (userRows.length === 0) {
    await db.insert(users).values({ id: userId, cohort: 'PB-2', timezone: 'Asia/Shanghai', ageGroup: 'adult' })
  }

  const deviceRows = await db
    .select({ id: devices.id })
    .from(devices)
    .where(eq(devices.deviceSn, device.sn))
    .limit(1)
  if (deviceRows.length === 0) {
    await db.insert(devices).values({
      id: `d-import-${device.sn}`,
      userId,
      deviceSn: device.sn,
      model: device.model,
      firmware: device.firmware,
      capabilities: capabilitiesForModel(device.model),
    })
  }
  return userId
}

function numberSignature(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'number') return String(v)
  return String(v)
}

function positionSignature(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'string') return v
  const obj = v as Record<string, number>
  return ['lateral', 'prone', 'supine', 'upright'].map((k) => `${k}:${obj[k] ?? 0}`).join(',')
}

/** DATA-02 原始血氧样本签名：补传时样本变化也要触发整夜替换 */
function spo2SamplesSignature(v: unknown): string {
  if (!Array.isArray(v) || v.length === 0) return 'null'
  return v
    .map((item) => {
      const row = item as { at?: unknown; spo2?: unknown }
      const at = row.at instanceof Date ? row.at.toISOString() : String(row.at ?? '')
      return `${at}:${numberSignature(row.spo2)}`
    })
    .join('|')
}

/** 段内容签名：用于判定「同夜重复导入」是否真的没有变化 */
export function segmentSignature(seg: TelemetrySegment): string {
  return JSON.stringify([
    seg.segmentNo,
    Boolean(seg.isNap),
    seg.startTs.toISOString(),
    seg.endTs.toISOString(),
    numberSignature(seg.usageMinutes),
    numberSignature(seg.eventIndex),
    numberSignature(seg.leakMedian),
    numberSignature(seg.leakP95),
    numberSignature(seg.pressureAvg),
    numberSignature(seg.pressureP95),
    seg.mode,
    [...seg.alarmCodes].sort().join('|'),
    numberSignature(seg.spo2Avg),
    numberSignature(seg.spo2Min),
    spo2SamplesSignature(seg.spo2Samples),
    numberSignature(seg.hrAvg),
    positionSignature(seg.position),
    seg.dataCompleteness,
    seg.clockDriftSeconds,
    seg.sourceChannel,
  ])
}

/** 库内时间戳统一折算成 ISO 再比较（drizzle 读回 Date，原始 SQL 读回带偏移字符串） */
function toIsoTimestamp(v: unknown): string {
  if (v instanceof Date) return v.toISOString()
  let text = String(v).trim().replace(' ', 'T')
  // Postgres 的 +00 / -05 偏移补成 +00:00 才能被 Date 解析
  text = text.replace(/([+-]\d{2})$/, '$1:00')
  const d = new Date(text)
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString()
}

/** 库内行的最小签名入参（drizzle select 出来的驼峰字段） */
export interface ExistingSegmentRow {
  segmentNo: number
  isNap: boolean
  startTs: Date
  endTs: Date
  usageMinutes: unknown
  eventIndex: unknown
  leakMedian: unknown
  leakP95: unknown
  pressureAvg: unknown
  pressureP95: unknown
  mode: string
  alarmCodes: string[]
  spo2Avg: unknown
  spo2Min: unknown
  spo2Samples?: unknown
  hrAvg: unknown
  position: unknown
  dataCompleteness: number
  clockDriftSeconds: number
  sourceChannel: string
}

/** 库内行签名（jsonb 读回可能是 number / 哨兵字符串 / null） */
export function rowSignature(row: ExistingSegmentRow): string {
  return JSON.stringify([
    row.segmentNo,
    Boolean(row.isNap),
    toIsoTimestamp(row.startTs),
    toIsoTimestamp(row.endTs),
    numberSignature(row.usageMinutes),
    numberSignature(row.eventIndex),
    numberSignature(row.leakMedian),
    numberSignature(row.leakP95),
    numberSignature(row.pressureAvg),
    numberSignature(row.pressureP95),
    row.mode,
    [...(row.alarmCodes ?? [])].sort().join('|'),
    numberSignature(row.spo2Avg),
    numberSignature(row.spo2Min),
    spo2SamplesSignature(row.spo2Samples),
    numberSignature(row.hrAvg),
    positionSignature(row.position),
    Number(row.dataCompleteness),
    Number(row.clockDriftSeconds),
    row.sourceChannel,
  ])
}

function toInsertRow(seg: TelemetrySegment, quality: DataQuality, reasons: Array<{ code: string; detail: string }>) {
  return {
    deviceSn: seg.deviceSn,
    model: seg.model,
    firmware: seg.firmware,
    nightDate: seg.nightDate,
    segmentNo: seg.segmentNo,
    startTs: seg.startTs,
    endTs: seg.endTs,
    usageMinutes: seg.usageMinutes,
    eventIndex: seg.eventIndex,
    leakMedian: seg.leakMedian,
    leakP95: seg.leakP95,
    pressureAvg: seg.pressureAvg,
    pressureP95: seg.pressureP95,
    mode: seg.mode,
    alarmCodes: seg.alarmCodes,
    spo2Avg: seg.spo2Avg,
    spo2Min: seg.spo2Min,
    spo2Samples: serializeSpo2Samples(seg.spo2Samples),
    hrAvg: seg.hrAvg,
    position:
      seg.position === UNSUPPORTED || seg.position === null || typeof seg.position === 'string'
        ? seg.position
        : { ...seg.position },
    dataCompleteness: seg.dataCompleteness,
    clockDriftSeconds: seg.clockDriftSeconds,
    sourceChannel: seg.sourceChannel,
    ingestedAt: seg.ingestedAt,
    isNap: seg.isNap ?? false,
    quality,
    qualityReasons: reasons,
  }
}

/**
 * 导入一批段（同一设备，可跨多夜）。调用方保证段已通过逐行校验。
 *
 * 返回逐夜结论，供 CLI 输出成功/跳过/替换报告。
 */
export async function importTelemetrySegments(
  db: Db,
  segments: TelemetrySegment[],
): Promise<ImportSummary> {
  if (segments.length === 0) {
    throw new Error('没有可导入的段')
  }
  const first = segments[0] as TelemetrySegment
  const device: ImportDevice = { sn: first.deviceSn, model: first.model, firmware: first.firmware }

  for (const seg of segments) {
    if (seg.deviceSn !== device.sn) {
      throw new Error(`一次导入只允许单个设备：${device.sn} / ${seg.deviceSn}`)
    }
  }

  const userId = await ensureImportDevice(db, device)

  const byNight = new Map<string, TelemetrySegment[]>()
  for (const seg of segments) {
    const list = byNight.get(seg.nightDate) ?? []
    list.push(seg)
    byNight.set(seg.nightDate, list)
  }

  const nights: NightImportOutcome[] = []
  const qualityCounts: Record<string, number> = {}
  let segmentsWritten = 0
  let segmentsUnchanged = 0

  for (const nightDate of [...byNight.keys()].sort()) {
    const all = sortSegments(byNight.get(nightDate) ?? [])
    // 补觉段（is_nap）单独定级：短补觉不能把治疗夜拖成「样本不足」
    const nightSegs = all.filter((s) => !s.isNap)
    const napSegs = all.filter((s) => s.isNap)
    const nightAssessment = assessQuality(nightSegs)
    const napAssessment = assessQuality(napSegs)
    const rows = [
      ...nightSegs.map((s) =>
        toInsertRow(s, nightAssessment.quality, nightAssessment.reasons.map((r) => ({ code: r.code, detail: r.detail }))),
      ),
      ...napSegs.map((s) =>
        toInsertRow(s, napAssessment.quality, napAssessment.reasons.map((r) => ({ code: r.code, detail: r.detail }))),
      ),
    ]
    const quality = nightSegs.length > 0 ? nightAssessment.quality : napAssessment.quality
    const reasons = nightSegs.length > 0 ? nightAssessment.reasons : napAssessment.reasons
    const ordered = [...nightSegs, ...napSegs]

    const outcome = await db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(telemetrySegments)
        .where(and(eq(telemetrySegments.deviceSn, device.sn), eq(telemetrySegments.nightDate, nightDate)))
        .orderBy(telemetrySegments.isNap, telemetrySegments.segmentNo)

      const before = existing.map(rowSignature).join('\n')
      const after = ordered.map(segmentSignature).join('\n')

      if (existing.length > 0 && before === after) {
        return { action: 'skipped' as const, count: 0 }
      }

      if (existing.length > 0) {
        await tx
          .delete(telemetrySegments)
          .where(and(eq(telemetrySegments.deviceSn, device.sn), eq(telemetrySegments.nightDate, nightDate)))
      }
      await tx.insert(telemetrySegments).values(rows)
      return { action: existing.length > 0 ? ('replaced' as const) : ('inserted' as const), count: rows.length }
    })

    if (outcome.action === 'skipped') segmentsUnchanged += ordered.length
    else segmentsWritten += outcome.count

    qualityCounts[quality] = (qualityCounts[quality] ?? 0) + 1
    nights.push({
      deviceSn: device.sn,
      nightDate,
      segments: ordered.length,
      quality,
      reasons: reasons.map((r) => `${r.code}:${r.detail}`),
      action: outcome.action,
    })
  }

  return { deviceSn: device.sn, userId, nights, segmentsWritten, segmentsUnchanged, qualityCounts }
}
