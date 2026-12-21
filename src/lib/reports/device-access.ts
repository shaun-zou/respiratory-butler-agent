/**
 * 报告类接口的设备归属校验（BE-06，收口 BE-03 §9 P2-2）。
 *
 * MVP 无登录态，报告接口默认按 `device` 参数取数。此前任意序列号都能查询，
 * 多用户前必须收口：
 * - 设备必须在 `devices` 表登记，未登记一律拒绝（404 `device_not_found`）；
 * - 显式传 `user` 时，必须与 `devices.user_id` 一致，否则拒绝（403 `device_not_owned`）；
 * - 未传 `user` 时按设备归属人取数（与既有 `resolveTrackingIdentity` 口径一致）。
 *
 * 只读校验，不写库、不改设备绑定；真实登录态/家庭共享属 FR-CHAT-09 域，留待后续任务。
 */

import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { devices } from '@/lib/db/schema'

export type DeviceAccessErrorReason = 'device_not_found' | 'device_not_owned'

export interface DeviceAccessOk {
  ok: true
  deviceSn: string
  /** 设备归属人；未显式传用户时即返回值 */
  userId: string
  model: string | null
}

export interface DeviceAccessFail {
  ok: false
  status: 403 | 404
  reason: DeviceAccessErrorReason
  detail: string
}

export type DeviceAccessResult = DeviceAccessOk | DeviceAccessFail

export interface DeviceAccessInput {
  /** 请求里的 device 参数；空值按默认设备 */
  deviceSn?: string | null
  /** 请求里的 user 参数 */
  userId?: string | null
  /** 缺省设备（与周报/晨间摘要接口一致） */
  defaultDeviceSn: string
}

export async function resolveDeviceAccess(db: Db, input: DeviceAccessInput): Promise<DeviceAccessResult> {
  const deviceSn = input.deviceSn?.trim() || input.defaultDeviceSn
  const requestedUser = input.userId?.trim() || null

  const rows = await db
    .select({ userId: devices.userId, model: devices.model })
    .from(devices)
    .where(eq(devices.deviceSn, deviceSn))
  const owners = [...new Set(rows.map((r) => r.userId))]

  if (owners.length === 0) {
    return {
      ok: false,
      status: 404,
      reason: 'device_not_found',
      detail: `设备 ${deviceSn} 未登记，无法查询报告数据。`,
    }
  }

  // devices 表未强制 device_sn 唯一：若出现多个归属人，拒绝按任一方查询，避免登记冲突被当成归属
  if (owners.length > 1) {
    return {
      ok: false,
      status: 403,
      reason: 'device_not_owned',
      detail: '该设备登记归属存在冲突，暂不能查询报告数据。',
    }
  }

  const owner = owners[0]!
  if (requestedUser !== null && requestedUser !== owner) {
    return {
      ok: false,
      status: 403,
      reason: 'device_not_owned',
      detail: '该设备不属于当前用户，不能查询其报告数据。',
    }
  }

  return { ok: true, deviceSn, userId: owner, model: rows[0]?.model ?? null }
}
