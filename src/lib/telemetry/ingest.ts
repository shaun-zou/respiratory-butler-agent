/**
 * 遥测入库与幂等去重（DR-08）。
 *
 * 幂等键 = 设备序列号 + 治疗夜 + 数据段序号。
 * 同一段重复上报 N 次仍只有 1 条记录。
 *
 * 本模块是纯逻辑，不依赖数据库；落库由 lib/db 负责。
 */

import { segmentKey, type TelemetrySegment } from '@/lib/telemetry/fields'

export interface IngestResult {
  /** 新增的段 */
  inserted: TelemetrySegment[]
  /** 被判为重复而丢弃的段（保留首次出现的那条） */
  duplicates: TelemetrySegment[]
  /** 幂等键冲突但内容不同的段（需人工介入，不静默覆盖） */
  conflicts: Array<{ key: string; existing: TelemetrySegment; incoming: TelemetrySegment }>
}

function sameContent(a: TelemetrySegment, b: TelemetrySegment): boolean {
  return (
    a.startTs.getTime() === b.startTs.getTime() &&
    a.endTs.getTime() === b.endTs.getTime() &&
    a.usageMinutes === b.usageMinutes &&
    a.eventIndex === b.eventIndex &&
    a.leakP95 === b.leakP95 &&
    a.pressureAvg === b.pressureAvg &&
    a.firmware === b.firmware &&
    a.dataCompleteness === b.dataCompleteness
  )
}

/**
 * 把一批段合并进已有集合。
 *
 * - 幂等键不存在 → 新增
 * - 幂等键存在且内容一致 → 判为重复，丢弃
 * - 幂等键存在但内容不同 → 判为冲突，不覆盖，交人工
 *
 * 「先到先得」：重复上报不会更新已有记录，避免历史结论被静默改写。
 */
export function ingestSegments(
  existing: TelemetrySegment[],
  incoming: TelemetrySegment[],
): IngestResult {
  const byKey = new Map<string, TelemetrySegment>()
  for (const s of existing) byKey.set(segmentKey(s), s)

  const inserted: TelemetrySegment[] = []
  const duplicates: TelemetrySegment[] = []
  const conflicts: IngestResult['conflicts'] = []

  for (const seg of incoming) {
    const key = segmentKey(seg)
    const found = byKey.get(key)
    if (!found) {
      byKey.set(key, seg)
      inserted.push(seg)
      continue
    }
    if (sameContent(found, seg)) {
      duplicates.push(seg)
    } else {
      conflicts.push({ key, existing: found, incoming: seg })
    }
  }

  return { inserted, duplicates, conflicts }
}

/** 按段序号排序，保证后续计算的确定性 */
export function sortSegments(segments: TelemetrySegment[]): TelemetrySegment[] {
  return [...segments].sort((a, b) => a.segmentNo - b.segmentNo || a.startTs.getTime() - b.startTs.getTime())
}
