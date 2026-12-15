/**
 * 事件识别与三重去抖（T2-4，FR-MON-06，AC-10）。
 *
 * 三重去抖：时间窗 + 持续性 + 复现性。
 * - 单次波动不成立事件（持续性）
 * - 同一事件 30 分钟内不重复成立（时间窗）
 * - 跨晚事件需连续 ≥2 晚成立才升级（复现性）
 * - 同晚同类 >5 次合并为一条
 */

import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'

export type EventType = 'leak_spike' | 'ahi_spike' | 'spo2_drop' | 'interruption' | 'short_usage'

export type EventStatus = 'confirmed' | 'pending_review'

export interface RawSignal {
  type: EventType
  nightDate: string
  startTs: Date
  endTs: Date
  dataCompleteness: number
}

export interface NightEvent {
  type: EventType
  nightDate: string
  startTs: Date
  endTs: Date
  dataCompleteness: number
  status: EventStatus
  /** 同晚同类被合并的原始信号数 */
  mergedCount: number
  /** 跨晚连续成立晚数 */
  crossNightStreak: number
}

export interface DetectOptions {
  thresholds?: Thresholds
  /** 持续性门槛：短于该时长的波动不成立事件 */
  minDurationMinutes?: number
}

export const DEFAULT_MIN_DURATION_MINUTES = 10
export const MERGE_THRESHOLD = 5

function durationMinutes(s: RawSignal): number {
  return (s.endTs.getTime() - s.startTs.getTime()) / 60000
}

/**
 * 单夜去抖：持续性 → 时间窗 → 合并。
 */
export function detectEvents(signals: RawSignal[], opts: DetectOptions = {}): NightEvent[] {
  const th = opts.thresholds ?? DEFAULT_THRESHOLDS
  const minDuration = opts.minDurationMinutes ?? DEFAULT_MIN_DURATION_MINUTES
  const cooldown = th.eventCooldownMinutes

  const sorted = [...signals].sort((a, b) => a.startTs.getTime() - b.startTs.getTime())

  // 1) 持续性：单次波动不成立事件
  const persistent = sorted.filter((s) => durationMinutes(s) >= minDuration)

  // 2) 时间窗：同类事件冷却期内不重复成立
  const deduped: RawSignal[] = []
  for (const s of persistent) {
    const last = [...deduped].reverse().find((d) => d.type === s.type)
    if (last) {
      const gap = (s.startTs.getTime() - last.endTs.getTime()) / 60000
      if (gap < cooldown) continue
    }
    deduped.push(s)
  }

  // 3) 同晚同类 >5 次合并为一条
  const byType = new Map<EventType, RawSignal[]>()
  for (const s of deduped) {
    const list = byType.get(s.type) ?? []
    list.push(s)
    byType.set(s.type, list)
  }

  const out: NightEvent[] = []
  for (const [type, list] of byType) {
    const merged = list.length > MERGE_THRESHOLD
    const group = merged ? list : list
    for (const s of group) {
      out.push({
        type,
        nightDate: s.nightDate,
        startTs: s.startTs,
        endTs: s.endTs,
        dataCompleteness: s.dataCompleteness,
        status: 'pending_review',
        mergedCount: merged ? list.length : 1,
        crossNightStreak: 1,
      })
    }
    if (merged) {
      // 合并后只保留一条，覆盖整段时间范围
      out.splice(out.length - group.length, group.length, {
        type,
        nightDate: group[0]!.nightDate,
        startTs: group[0]!.startTs,
        endTs: group[group.length - 1]!.endTs,
        dataCompleteness: Math.min(...group.map((g) => g.dataCompleteness)),
        status: 'pending_review',
        mergedCount: list.length,
        crossNightStreak: 1,
      })
    }
  }

  return out.sort((a, b) => a.startTs.getTime() - b.startTs.getTime())
}

/**
 * 跨晚复现性：同一类型事件连续 ≥N 晚成立才升级为 confirmed。
 * 不满足时保持 pending_review，不触发打扰。
 */
export function escalateAcrossNights(
  eventsByNight: Array<{ nightDate: string; events: NightEvent[] }>,
  opts: DetectOptions = {},
): NightEvent[] {
  const th = opts.thresholds ?? DEFAULT_THRESHOLDS
  const need = th.eventCrossNightCount

  const sorted = [...eventsByNight].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const out: NightEvent[] = []

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!
    for (const ev of cur.events) {
      let streak = 1
      for (let j = i - 1; j >= 0; j--) {
        const prev = sorted[j]!
        if (prev.events.some((p) => p.type === ev.type)) streak += 1
        else break
      }
      out.push({
        ...ev,
        crossNightStreak: streak,
        status: streak >= need ? 'confirmed' : 'pending_review',
      })
    }
  }
  return out
}
