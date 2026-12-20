/**
 * 埋点身份维度（BE-02 / AC-19）。
 *
 * 报告类接口没有登录态，但埋点不能把用户与分群写死：
 * - userId 优先取请求参数，其次取设备归属人（devices.user_id）；
 * - cohort 优先取请求参数，其次读库内 users.cohort（不把 PB-3 记成 PB-2）；
 * - 报告页没有对话会话时，session 显式登记为 `s-unspecified`（不伪造会话号）。
 *
 * 用户或分群都无法确定时返回 null，调用方跳过埋点（宁缺不假）。
 */

import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { devices, users } from '@/lib/db/schema'
import type { Cohort } from '@/lib/tracking/events'

/** 报告页未传 session 时的显式登记值（已登记，含义：无对话会话的报告视图） */
export const UNSPECIFIED_SESSION_ID = 's-unspecified'

export function normalizeCohort(raw: string | null | undefined): Cohort | null {
  return raw === 'PB-1' || raw === 'PB-2' || raw === 'PB-3' ? raw : null
}

export interface TrackingIdentity {
  userId: string
  cohort: Cohort
  sessionId: string
}

export async function resolveTrackingIdentity(
  db: Db,
  input: {
    userId?: string | null
    cohort?: string | null
    sessionId?: string | null
    deviceSn?: string | null
  },
): Promise<TrackingIdentity | null> {
  let userId = input.userId?.trim() || null
  if (!userId && input.deviceSn) {
    const rows = await db
      .select({ userId: devices.userId })
      .from(devices)
      .where(eq(devices.deviceSn, input.deviceSn))
      .limit(1)
    userId = rows[0]?.userId ?? null
  }
  if (!userId) return null

  let cohort = normalizeCohort(input.cohort)
  if (!cohort) {
    const rows = await db
      .select({ cohort: users.cohort })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
    cohort = normalizeCohort(rows[0]?.cohort ?? null)
  }
  if (!cohort) return null

  return {
    userId,
    cohort,
    sessionId: input.sessionId?.trim() || UNSPECIFIED_SESSION_ID,
  }
}
