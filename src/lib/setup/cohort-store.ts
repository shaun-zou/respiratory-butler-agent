/**
 * 首次选择的 cohort 落库（EX-01 / 决策 B-4a，AC-33）。
 *
 * 演示环境的即时分流靠 cookie（SSR 可读、无闪烁）；这里把同一选择写入
 * `users.cohort`，保证刷新与跨页后不丢：
 * - 选「没有」→ `users.cohort = PB-3`；
 * - 选「有」→ 只把 PB-3 纠正回 PB-2，已按绑定日期分好的 PB-1/PB-2 不覆盖。
 *
 * 不新增字段、不改 schema，只更新种子单用户的分群值。
 */

import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { users } from '@/lib/db/schema'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import type { DeviceChoice } from '@/lib/setup/first-run'
import type { Cohort } from '@/lib/tracking/events'

function asCohort(value: string | null | undefined): Cohort | null {
  return value === 'PB-1' || value === 'PB-2' || value === 'PB-3' ? value : null
}

/**
 * 选择后的分群值（纯函数，便于单测锁定语义）。
 *
 * 「有」不直接写成 PB-2：已绑定满 90 天的用户可能是 PB-2，未满 90 天是 PB-1，
 * 这两种都由设备绑定推导，只有 PB-3（无设备选择）需要被纠正。
 */
export function nextCohortForChoice(choice: DeviceChoice, current: Cohort | null): Cohort {
  if (choice === 'none') return 'PB-3'
  return current === 'PB-3' || current === null ? 'PB-2' : current
}

/** 读取已落库的分群；表为空或值为脏数据时返回 null（首页按未选择处理） */
export async function loadPersistedCohortFrom(db: Db): Promise<Cohort | null> {
  const rows = await db
    .select({ cohort: users.cohort })
    .from(users)
    .where(eq(users.id, SEED_USER_ID))
    .limit(1)
  return asCohort(rows[0]?.cohort)
}

/** 运行时读取；数据库不可用时返回 null，不阻断首页渲染 */
export async function loadPersistedCohort(): Promise<Cohort | null> {
  try {
    const { db } = await getRuntimeDb()
    return await loadPersistedCohortFrom(db)
  } catch {
    return null
  }
}

/** 写入选择并返回落库后的分群；调用方需先确保库已迁移且种子用户存在 */
export async function saveCohortChoice(db: Db, choice: DeviceChoice): Promise<Cohort> {
  const current = await loadPersistedCohortFrom(db)
  const next = nextCohortForChoice(choice, current)
  await db
    .insert(users)
    .values({ id: SEED_USER_ID, cohort: next, timezone: 'Asia/Shanghai', ageGroup: 'adult' })
    .onConflictDoUpdate({ target: users.id, set: { cohort: next } })
  return next
}
