/**
 * 埋点落库（D-09 / AC-19）。
 *
 * 去重键 = 事件名 + 会话 + 用户 + 客户端时间 + 属性指纹；重复上报只落一条。
 * 落库失败不抛给调用方，返回失败计数供日志与重试（AC-21 不断供）。
 */

import { trackingEvents } from '@/lib/db/schema'
import type { Db } from '@/lib/db/client'
import type { EventName, TrackingEvent } from '@/lib/tracking/events'

export function dedupeKeyOf(e: TrackingEvent): string {
  const c = e.common
  const props = JSON.stringify(e.props, Object.keys(e.props).sort())
  return [e.name, c.session_id, c.user_id, String(c.ts_client), props].join('|')
}

export interface PersistTrackingResult {
  written: number
  skipped: number
  failed: number
}

export async function persistTrackingEvents(
  db: Db,
  events: readonly TrackingEvent[],
): Promise<PersistTrackingResult> {
  let written = 0
  let skipped = 0
  let failed = 0

  for (const e of events) {
    try {
      const inserted = await db
        .insert(trackingEvents)
        .values({
          eventName: e.name,
          common: e.common as unknown as Record<string, unknown>,
          props: e.props,
          dedupeKey: dedupeKeyOf(e),
        })
        .onConflictDoNothing({ target: trackingEvents.dedupeKey })
        .returning({ id: trackingEvents.id })
      if (inserted.length > 0) written += 1
      else skipped += 1
    } catch {
      failed += 1
    }
  }

  return { written, skipped, failed }
}

export interface TrackingRow {
  eventName: string
  common: Record<string, unknown>
  props: Record<string, unknown>
}

/** 从库里读回事件，供指标复现与回归（AC-19 不依赖内存 Tracker） */
export function eventsFromRows(rows: readonly TrackingRow[]): TrackingEvent[] {
  return rows.map((r) => ({
    name: r.eventName as EventName,
    common: r.common as unknown as TrackingEvent['common'],
    props: r.props,
  }))
}
