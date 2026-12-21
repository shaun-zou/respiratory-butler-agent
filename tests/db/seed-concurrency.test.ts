/**
 * M2-2 收口 P1：空库并发首请的种子单飞（S1 回归）。
 *
 * 现象：空库同时首请 `/api/reports/weekly` 与 `/api/reports/weekly/comparison` 时，
 * 两条路由各自「先 count 再 insert」，都看到空库 → 都写种子 → 后写的一方撞
 * `users_pkey`（`Key (id)=(u-seed-1)`），路由抛错、框架层返回 500。
 *
 * 本文件锁定修复后的行为：
 * 1. 5 个并发首请（weekly / comparison 交替）全部 200，不再出现 500；
 * 2. 种子只落一份（用户 / 设备各 1 行、段无重复）；
 * 3. `ensureSeeded` 对同一个 Db 共享同一个 seed promise（不按路由各起一份）；
 * 4. 种子写入幂等：重复执行 `seedDatabase` 不报错、不新增行。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, ensureSeeded, seedDatabase } from '@/lib/db/seed'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-seed-race-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

type GetHandler = (req?: Request) => Promise<Response>

let weeklyGet: GetHandler
let comparisonGet: GetHandler

beforeAll(async () => {
  const [weekly, comparison] = await Promise.all([
    import('@/app/api/reports/weekly/route'),
    import('@/app/api/reports/weekly/comparison/route'),
  ])
  weeklyGet = weekly.GET as GetHandler
  comparisonGet = comparison.GET as GetHandler
})

afterAll(async () => {
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

describe('M2-2 收口 P1 · 空库并发首请', () => {
  it('weekly + comparison 并发首请 5 次全部 200，种子只落一份', async () => {
    const requests: Array<Promise<Response>> = []
    for (let i = 0; i < 5; i += 1) {
      requests.push(
        i % 2 === 0
          ? weeklyGet()
          : comparisonGet(new Request('http://localhost/api/reports/weekly/comparison')),
      )
    }

    // handler 直接调用时，未捕获的 500 会变成 rejected promise；
    // 这里统一折算成状态码，便于断言「5/5 均 200、无 500」。
    const settled = await Promise.allSettled(requests)
    const statuses = settled.map((r) => {
      if (r.status === 'fulfilled') return r.value.status
      return 500
    })
    expect(statuses).toEqual([200, 200, 200, 200, 200])

    const failures = settled
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason)))
    expect(failures).toEqual([])

    const { db } = await getRuntimeDb()

    const users = await db.execute(sql`select count(*)::int as n from users where id = ${SEED_USER_ID}`)
    expect((users.rows[0] as { n: number }).n).toBe(1)

    const devices = await db.execute(sql`select count(*)::int as n from devices`)
    expect((devices.rows[0] as { n: number }).n).toBe(1)

    // 种子只落一份：总段数等于幂等键去重后的段数
    const segments = await db.execute(
      sql`select count(*)::int as total,
                 count(distinct (device_sn, night_date, segment_no, is_nap))::int as distinct_total
          from telemetry_segments`,
    )
    const counts = segments.rows[0] as { total: number; distinct_total: number }
    expect(counts.total).toBeGreaterThan(60)
    expect(counts.total).toBe(counts.distinct_total)

    // 两个路由都读到了种子数据，而不是空库
    const weekly = await weeklyGet()
    expect(weekly.status).toBe(200)
    const weeklyBody = (await weekly.json()) as { sampleNights?: number; window?: { from?: string } }
    expect(weeklyBody.sampleNights ?? 0).toBeGreaterThan(0)
    expect(weeklyBody.window?.from).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('ensureSeeded 对同一个 Db 共享同一个 seed promise', async () => {
    const created = await createDb({ migrateOnCreate: true })
    try {
      const [first, second] = [ensureSeeded(created.db), ensureSeeded(created.db)]
      expect(second).toBe(first)
      await first
    } finally {
      await created.client.close()
    }
  })

  it('种子写入幂等：重复 seedDatabase 不报错、不新增行', async () => {
    const created = await createDb({ migrateOnCreate: true })
    try {
      const first = await seedDatabase(created.db)
      const before = await created.db.execute(sql`select count(*)::int as n from telemetry_segments`)
      const second = await seedDatabase(created.db)
      const after = await created.db.execute(sql`select count(*)::int as n from telemetry_segments`)

      expect((before.rows[0] as { n: number }).n).toBe(first.segments)
      expect((after.rows[0] as { n: number }).n).toBe(first.segments)
      expect(second.nights).toBe(first.nights)

      const users = await created.db.execute(sql`select count(*)::int as n from users`)
      expect((users.rows[0] as { n: number }).n).toBe(1)
    } finally {
      await created.client.close()
    }
  })
})
