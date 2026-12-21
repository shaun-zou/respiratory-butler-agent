/**
 * 埋点落库（D-09 / AC-19）。
 *
 * 去重键：
 * - 追问事件（`rpt_insight_followup`）以 `followup_id` 为幂等键，
 *   同一轮追问的重试 / 刷新 / 并发请求不重复落事件（BE-06 收口 BE-03 §9 P2-1）；
 * - 其余事件沿用「事件名 + 会话 + 用户 + 客户端时间 + 属性指纹」。
 * 重复上报只落一条；落库失败不抛给调用方，返回失败计数供日志与重试（AC-21 不断供）。
 */

import { sql } from 'drizzle-orm'
import { trackingEvents } from '@/lib/db/schema'
import type { Db } from '@/lib/db/client'
import type { EventName, TrackingEvent } from '@/lib/tracking/events'
import type { FollowupActionType, FollowupActionValue } from '@/lib/tracking/followup-action'

export function dedupeKeyOf(e: TrackingEvent): string {
  const c = e.common
  // 追问事件：同一 followup_id 视为同一轮，重试/刷新不重复计数
  if (e.name === 'rpt_insight_followup') {
    const id = e.props.followup_id
    if (typeof id === 'string' && id.trim() !== '') {
      return [e.name, c.user_id, c.session_id, id.trim()].join('|')
    }
  }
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

/**
 * 回填追问的后续动作（BE-06 / AC-19）。
 *
 * 只更新同一用户、同一会话、同一 `followup_id` 的追问事件：
 * - 观测到动作 → `action_taken`；
 * - 新一轮追问开始（上一轮结束且未观测到动作）→ `no_action`。
 * 幂等：已是目标值的行不再更新，重复调用不会重复计数。
 */
export async function backfillFollowupAction(
  db: Db,
  input: {
    userId: string
    sessionId: string
    followupId: string
    action: FollowupActionValue
    actionType?: FollowupActionType | null
  },
): Promise<{ updated: number }> {
  const propsExpr = input.actionType
    ? sql`jsonb_set(jsonb_set(props, '{followup_action}', to_jsonb(${input.action}::text), true), '{followup_action_type}', to_jsonb(${input.actionType}::text), true)`
    : sql`jsonb_set(props, '{followup_action}', to_jsonb(${input.action}::text), true)`

  const res = await db.execute(sql`
    update tracking_events
    set props = ${propsExpr}
    where event_name = 'rpt_insight_followup'
      and props->>'followup_id' = ${input.followupId}
      and common->>'user_id' = ${input.userId}
      and common->>'session_id' = ${input.sessionId}
      and coalesce(props->>'followup_action', '') <> ${input.action}
    returning id
  `)
  return { updated: res.rows.length }
}

/**
 * 判断某一轮追问事件是否已落库（BE-06 复核 P2-2）。
 *
 * 动作回填必须绑定已存在的 `followup_id`：不存在时不得把新轮回填成 `action_taken`，
 * 也不允许客户端凭空造一轮动作。只按 user + session + followup_id 命中。
 */
export async function followupEventExists(
  db: Db,
  input: { userId: string; sessionId: string; followupId: string },
): Promise<boolean> {
  const res = await db.execute(sql`
    select 1
    from tracking_events
    where event_name = 'rpt_insight_followup'
      and props->>'followup_id' = ${input.followupId}
      and common->>'user_id' = ${input.userId}
      and common->>'session_id' = ${input.sessionId}
    limit 1
  `)
  return res.rows.length > 0
}

/** 从库里读回事件，供指标复现与回归（AC-19 不依赖内存 Tracker） */
export function eventsFromRows(rows: readonly TrackingRow[]): TrackingEvent[] {
  return rows.map((r) => ({
    name: r.eventName as EventName,
    common: r.common as unknown as TrackingEvent['common'],
    props: r.props,
  }))
}
