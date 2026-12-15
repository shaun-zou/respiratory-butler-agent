import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { trackingEvents } from '@/lib/db/schema'
import { dedupeKeyOf, eventsFromRows, persistTrackingEvents } from '@/lib/tracking/store'
import { computeMetricsFromEventList } from '@/lib/acceptance/tracking-metrics'
import type { TrackingEvent } from '@/lib/tracking/events'

const common = {
  user_id: 'u1',
  cohort: 'PB-2' as const,
  session_id: 's1',
  app_version: '0.1.0',
  os: 'web',
  device_model: 'SIM-100',
  ts_client: 1,
  ts_server: 1,
}

function events(): TrackingEvent[] {
  return [
    { name: 'chat_session_start', common, props: { entry_source: 'home' } },
    { name: 'chat_message_sent', common, props: { valid_turn_index: 1, confidence: 0.9 } },
    {
      name: 'chat_response_delivered',
      common,
      props: {
        tier: 'LB-1',
        first_token_ms: 12,
        is_degraded: false,
        has_disclaimer: true,
        is_intercepted: false,
        intercept_rule_ids: [],
        fact_check_passed: true,
        hallucinated_fields: [],
      },
    },
  ]
}

describe('D-09 · 埋点落库与去重（AC-19）', () => {
  let db: Db
  let close: () => void
  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
  })
  afterAll(async () => {
    close()
  })

  it('事件写入数据库并可查回', async () => {
    await db.delete(trackingEvents)
    const r = await persistTrackingEvents(db, events())
    expect(r).toEqual({ written: 3, skipped: 0, failed: 0 })
    const rows = await db.select().from(trackingEvents)
    expect(rows).toHaveLength(3)
    expect(rows.map((x) => x.eventName).sort()).toEqual([
      'chat_message_sent',
      'chat_response_delivered',
      'chat_session_start',
    ])
    expect(rows.every((x) => x.dedupeKey !== null)).toBe(true)
  })

  it('重复上报同一事件只落一条（幂等）', async () => {
    const again = await persistTrackingEvents(db, events())
    expect(again).toEqual({ written: 0, skipped: 3, failed: 0 })
    const rows = await db.select().from(trackingEvents)
    expect(rows).toHaveLength(3)
  })

  it('去重键含会话、用户、客户端时间与属性指纹', () => {
    const [a, b] = events()
    expect(dedupeKeyOf(a!)).not.toBe(dedupeKeyOf(b!))
    const c: TrackingEvent = { ...a!, props: { entry_source: 'push' } }
    expect(dedupeKeyOf(a!)).not.toBe(dedupeKeyOf(c))
  })

  it('从库内事件可复现 MA 指标，不依赖内存 Tracker', async () => {
    const rows = await db.select().from(trackingEvents)
    const metrics = computeMetricsFromEventList(
      eventsFromRows(rows.map((r) => ({ eventName: r.eventName, common: r.common, props: r.props }))),
    )
    expect(metrics.completionRate).toBe(0)
    const withTurn2: TrackingEvent[] = [
      ...events(),
      { name: 'chat_message_sent', common, props: { valid_turn_index: 2, confidence: 0.9 } },
    ]
    expect(computeMetricsFromEventList(withTurn2).completionRate).toBe(1)
  })
})
