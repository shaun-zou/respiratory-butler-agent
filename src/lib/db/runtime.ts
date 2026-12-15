/**
 * 运行时数据库单例（PGlite / Postgres 由 DATABASE_URL 决定）。
 *
 * 多个路由共用同一个连接，避免在同一数据目录上并发打开多个实例；
 * 启动时的迁移与种子由环境变量控制，默认「迁移开、种子关」：
 * - DB_AUTO_MIGRATE=0 关闭启动迁移（迁移改由 `npm run db:migrate` 显式执行）
 * - DB_AUTO_SEED=1   空库时写入 30 夜示例种子（示例数据，待审核）
 */

import { createDb, type DbConnection } from '@/lib/db/client'
import type { Db } from '@/lib/db/client'
import { ensureSeeded } from '@/lib/db/seed'

export interface RuntimeDbHandle {
  db: Db
  client: DbConnection
}

let dbPromise: Promise<RuntimeDbHandle> | null = null

/** 环境开关：缺省取 fallback；0/false/off/no 视为关闭 */
export function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  return !['0', 'false', 'off', 'no'].includes(raw.trim().toLowerCase())
}

async function initRuntimeDb(): Promise<RuntimeDbHandle> {
  const handle = await createDb({
    dataDir: process.env.PGLITE_DIR ?? './.pglite',
    migrateOnCreate: envFlag('DB_AUTO_MIGRATE', true),
  })

  if (envFlag('DB_AUTO_SEED', false)) {
    const result = await ensureSeeded(handle.db)
    console.log(
      `[db] 种子：${result.seeded ? `已写入 ${result.nights} 夜` : `跳过（已有 ${result.segments} 段）`}（示例数据，待审核）`,
    )
  }

  return handle
}

export function getRuntimeDb(): Promise<RuntimeDbHandle> {
  if (!dbPromise) {
    dbPromise = initRuntimeDb()
  }
  return dbPromise
}
