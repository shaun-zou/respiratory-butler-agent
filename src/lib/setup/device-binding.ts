/**
 * 设备绑定读取（首页首次门 / 自动分流）。
 *
 * 只读现有 `devices.created_at` 作为绑定日期，不新增字段；
 * 生产应改为按登录用户查询其真实绑定关系，这里沿用 MVP 的单用户种子账号。
 */

import { eq } from 'drizzle-orm'
import { devices } from '@/lib/db/schema'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'

export interface DeviceBinding {
  deviceBound: boolean
  /** 绑定天数；拿不到日期时为 null，分流按默认 PB-2 */
  deviceAgeDays: number | null
}

export async function loadDeviceBinding(): Promise<DeviceBinding> {
  try {
    const { db } = await getRuntimeDb()
    const rows = await db
      .select({ createdAt: devices.createdAt })
      .from(devices)
      .where(eq(devices.userId, SEED_USER_ID))
      .limit(1)
    const row = rows[0]
    if (!row) return { deviceBound: false, deviceAgeDays: null }

    const created = row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt))
    const ageDays = Number.isNaN(created.getTime())
      ? null
      : Math.floor((Date.now() - created.getTime()) / 86_400_000)
    return { deviceBound: true, deviceAgeDays: ageDays }
  } catch {
    // 数据库不可用时按未绑定处理，不阻断首页渲染
    return { deviceBound: false, deviceAgeDays: null }
  }
}
