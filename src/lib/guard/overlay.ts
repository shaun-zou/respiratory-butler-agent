/**
 * PG-19 免责声明浮层频次（FR-CHAT-08）。
 *
 * 硬约束：一次性浮层每日最多 1 次、每 7 天不超过 2 次；
 * 与 SA-1 文本声明独立计数（本模块只统计浮层展示，不改常驻小字）。
 * 时间戳由客户端持久化，判定为纯函数。
 */

export const OVERLAY_DAILY_MAX = 1
export const OVERLAY_WEEKLY_MAX = 2
export const OVERLAY_WEEK_DAYS = 7

export const OVERLAY_STORAGE_KEY = 'resp-disclaimer-overlay'

export interface OverlayCounts {
  today: number
  week: number
}

export interface OverlayDecision {
  show: boolean
  reason: 'first' | 'daily_cap' | 'weekly_cap'
  counts: OverlayCounts
}

function parseStamps(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((v): v is string => typeof v === 'string' && !Number.isNaN(new Date(v).getTime()))
  } catch {
    return []
  }
}

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
}

/** 统计：当日按自然日，周窗口按滚动 7 天 */
export function overlayCounts(stamps: readonly string[], at: Date = new Date()): OverlayCounts {
  const dayStart = startOfDay(at)
  const weekStart = at.getTime() - OVERLAY_WEEK_DAYS * 24 * 3600 * 1000
  let today = 0
  let week = 0
  for (const stamp of stamps) {
    const t = new Date(stamp).getTime()
    if (Number.isNaN(t) || t > at.getTime()) continue
    if (t >= dayStart) today += 1
    if (t >= weekStart) week += 1
  }
  return { today, week }
}

export function shouldShowOverlay(stamps: readonly string[], at: Date = new Date()): OverlayDecision {
  const counts = overlayCounts(stamps, at)
  if (counts.week >= OVERLAY_WEEKLY_MAX) {
    return { show: false, reason: 'weekly_cap', counts }
  }
  if (counts.today >= OVERLAY_DAILY_MAX) {
    return { show: false, reason: 'daily_cap', counts }
  }
  return { show: true, reason: 'first', counts }
}

/** 记录一次浮层展示；只保留近 8 天，避免本地无限增长 */
export function recordOverlay(stamps: readonly string[], at: Date = new Date()): string[] {
  const cutoff = at.getTime() - (OVERLAY_WEEK_DAYS + 1) * 24 * 3600 * 1000
  const kept = stamps.filter((s) => {
    const t = new Date(s).getTime()
    return !Number.isNaN(t) && t >= cutoff
  })
  return [...kept, at.toISOString()]
}

export function parseOverlay(raw: string | null): string[] {
  return parseStamps(raw)
}

export function serializeOverlay(stamps: readonly string[]): string {
  return JSON.stringify(stamps)
}
