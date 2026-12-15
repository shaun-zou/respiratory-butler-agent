/**
 * 数据库驱动选择与迁移入口（阶段 1）。
 *
 * 覆盖：
 * - 驱动优先级：显式入参 > DB_DRIVER > DATABASE_URL > 默认 PGlite
 * - PGlite 默认路径：迁移可执行、可关闭
 * - Postgres 路径：连接串解析与惰性连接（真实连接由 scripts/verify-postgres.ts 覆盖）
 *
 * 说明：本环境无 Docker，Postgres 驱动不做真实连接断言，避免测试依赖外部服务；
 * 真实 Postgres 的迁移/种子验证见 docs/staging-runbook.md 与 npm run verify:pg。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, resolveDatabaseTarget } from '@/lib/db/client'
import { ensureSeeded } from '@/lib/db/seed'

const ENV_KEYS = ['DATABASE_URL', 'DB_DRIVER'] as const
let saved: Record<string, string | undefined> = {}

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
  for (const k of ENV_KEYS) delete process.env[k]
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    const v = saved[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('驱动解析（DATABASE_URL 切换）', () => {
  it('无环境变量时默认 PGlite（本地免 Docker）', () => {
    expect(resolveDatabaseTarget()).toEqual({ driver: 'pglite' })
  })

  it('设置 DATABASE_URL 时切到 postgres', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/breath'
    expect(resolveDatabaseTarget()).toEqual({
      driver: 'postgres',
      url: 'postgresql://u:p@127.0.0.1:5432/breath',
    })
  })

  it('DB_DRIVER=pglite 可覆盖已注入的连接串（本地测试用）', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/breath'
    process.env.DB_DRIVER = 'pglite'
    expect(resolveDatabaseTarget().driver).toBe('pglite')
  })

  it('显式入参优先于环境变量', () => {
    process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/breath'
    expect(resolveDatabaseTarget({ driver: 'pglite' }).driver).toBe('pglite')
    process.env.DB_DRIVER = 'pglite'
    expect(resolveDatabaseTarget({ driver: 'postgres', url: 'postgresql://x/y' }).driver).toBe('postgres')
  })

  it('postgres 驱动缺连接串时明确报错', () => {
    expect(() => resolveDatabaseTarget({ driver: 'postgres' })).toThrow(/DATABASE_URL/)
  })
})

describe('PGlite 默认驱动', () => {
  it('创建即迁移，14 张表就绪且可关闭', async () => {
    const { db, client } = await createDb({ migrateOnCreate: true })
    try {
      expect(client.driver).toBe('pglite')
      const rows = await db.execute(
        sql`select table_name from information_schema.tables where table_schema = 'public'`,
      )
      expect(rows.rows.length).toBeGreaterThanOrEqual(14)
    } finally {
      await client.close()
    }
  })

  it('ensureSeeded 只写一次，重复调用不覆盖已有数据', async () => {
    const { db, client } = await createDb({ migrateOnCreate: true })
    try {
      const first = await ensureSeeded(db)
      expect(first.seeded).toBe(true)
      expect(first.nights).toBe(30)

      const second = await ensureSeeded(db)
      expect(second.seeded).toBe(false)
      expect(second.segments).toBe(first.segments)

      const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
      expect(Number((rows.rows[0] as { n: number }).n)).toBe(first.segments)
    } finally {
      await client.close()
    }
  })
})

describe('Postgres 驱动装配', () => {
  it('声明连接串即可创建，关闭时不残留连接', async () => {
    // migrateOnCreate: false 时连接池惰性连接，可在无 Postgres 的环境里验证装配
    const { db, client } = await createDb({
      driver: 'postgres',
      url: 'postgresql://breath:breath@127.0.0.1:5432/breath',
      migrateOnCreate: false,
      poolMax: 2,
    })
    expect(client.driver).toBe('postgres')
    expect(typeof db.execute).toBe('function')
    await client.close()
  })
})
