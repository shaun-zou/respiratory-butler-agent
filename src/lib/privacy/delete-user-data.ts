/**
 * DP-03 注销与删除：彻底清除该用户的健康数据。
 *
 * 删除范围：遥测原始段、派生夜指标、设备绑定、画像、授权、会话消息、工单、
 * 事件与提醒、埋点、判定留痕。删除不可恢复。
 * 仅保留一条最小注销留痕（不含消息、规则命中、免责声明与数据时点），
 * 并作为“禁止自动补种子”的标记，防止晨报把已删除的数据重新种回来。
 */

import type { Db } from '@/lib/db/client'
import { sql } from 'drizzle-orm'
import { writeDeletionTombstone } from '@/lib/db/seed'
import {
  alertDeliveries,
  auditLogs,
  baselines,
  devices,
  events,
  handoffs,
  messages,
  nights,
  profile,
  sessions,
  spo2LinkRecords,
  telemetrySegments,
  trackingEvents,
  userConsents,
} from '@/lib/db/schema'

export interface DeleteResult {
  deleted: Record<string, number>
  keptAuditTombstone: true
}

async function count(db: Db, table: string): Promise<number> {
  const rows = await db.execute(sql.raw(`select count(*)::int as n from ${table}`))
  return Number((rows.rows[0] as { n: number } | undefined)?.n ?? 0)
}

/** 彻底删除该用户的健康数据，只留一条最小注销留痕 */
export async function deleteAllUserData(db: Db): Promise<DeleteResult> {
  const before: Record<string, number> = {
    telemetry_segments: await count(db, 'telemetry_segments'),
    nights: await count(db, 'nights'),
    devices: await count(db, 'devices'),
    messages: await count(db, 'messages'),
    handoffs: await count(db, 'handoffs'),
    spo2_link_records: await count(db, 'spo2_link_records'),
  }

  // 先删派生/子表，再删设备与原始段，最后删画像与授权
  await db.delete(messages)
  await db.delete(sessions)
  await db.delete(handoffs)
  await db.delete(auditLogs)
  await db.delete(trackingEvents)
  await db.delete(alertDeliveries)
  await db.delete(events)
  // BE-02：血氧联动落库含治疗夜与低氧分钟，注销时一并清除
  await db.delete(spo2LinkRecords)
  await db.delete(nights)
  await db.delete(baselines)
  await db.delete(telemetrySegments)
  await db.delete(devices)
  await db.delete(profile)
  await db.delete(userConsents)

  // 最小留痕：只说明“已注销”，不含健康数据；同时阻止空库自动补种子
  await writeDeletionTombstone(db)

  return { deleted: before, keptAuditTombstone: true }
}
