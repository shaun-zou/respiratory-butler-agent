/**
 * 数据库客户端：PGlite / Postgres 双驱动（阶段 1，部署包前置）。
 *
 * 驱动选择顺序：
 * 1. 显式入参 `driver`（测试与脚本用，保证确定性）；
 * 2. 环境变量 `DB_DRIVER=pglite|postgres`；
 * 3. 有 `DATABASE_URL` → postgres，否则 → pglite（本地默认，免 Docker）。
 *
 * 两种驱动共用同一套 schema、同一份 drizzle/ 迁移与同一套查询，业务代码只依赖 `Db`。
 * 数据目录与连接串都不改变 schema 语义，治疗夜口径与质量分级不受影响。
 */

import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite'
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator'
import { drizzle as drizzleNodePg, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { join } from 'node:path'
import * as schema from '@/lib/db/schema'

/**
 * 业务代码只依赖这个类型。
 *
 * 两种驱动的查询构造器完全一致，差异只在结果载体（HKT）；
 * 这里以 node-postgres 的结果类型作为公共契约，PGlite 实例在创建处显式收敛，
 * 避免 20+ 个路由与测试文件逐个改签名。两者返回的 rows 形状相同（Record<string, unknown>[]）。
 */
export type Db = NodePgDatabase<typeof schema>

export type DbDriver = 'pglite' | 'postgres'

export interface DbConnection {
  driver: DbDriver
  /** 关闭连接：PGlite 关闭数据目录，Postgres 关闭连接池 */
  close(): Promise<void>
}

export interface CreateDbOptions {
  /** PGlite 数据目录；缺省为内存库（测试用）。driver=postgres 时忽略 */
  dataDir?: string
  /** 是否在创建后执行迁移，默认 true */
  migrateOnCreate?: boolean
  /** 显式指定驱动，优先于环境变量 */
  driver?: DbDriver
  /** 显式连接串，缺省读 DATABASE_URL */
  url?: string
  /** Postgres 连接池上限，默认 10 */
  poolMax?: number
}

/** 迁移目录按进程工作目录解析，避免打包器无法静态分析 import.meta.url */
const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle')

/**
 * 解析本次要用的驱动与连接串（纯函数，便于单测锁定优先级）。
 *
 * 注意：`DATABASE_URL` 存在但显式 `DB_DRIVER=pglite` 时仍走 PGlite，
 * 用于在已注入生产连接串的环境里跑本地测试。
 */
export function resolveDatabaseTarget(opts: Pick<CreateDbOptions, 'driver' | 'url'> = {}): {
  driver: DbDriver
  url?: string
} {
  const url = opts.url ?? process.env.DATABASE_URL
  const envDriver = process.env.DB_DRIVER
  const driver =
    opts.driver ??
    (envDriver === 'pglite' || envDriver === 'postgres' ? envDriver : url ? 'postgres' : 'pglite')

  if (driver === 'postgres') {
    if (!url) {
      throw new Error('postgres 驱动需要 DATABASE_URL（或显式 url 参数）')
    }
    return { driver, url }
  }
  return { driver }
}

export async function createDb(opts: CreateDbOptions = {}): Promise<{ db: Db; client: DbConnection }> {
  const target = resolveDatabaseTarget(opts)

  if (target.driver === 'postgres') {
    const pool = new Pool({ connectionString: target.url, max: opts.poolMax ?? 10 })
    // 连接池默认惰性连接；显式挂错误监听，避免空闲连接报错把进程打挂
    pool.on('error', (err) => {
      console.error('[db] Postgres 空闲连接错误：', err.message)
    })
    const nodeDb = drizzleNodePg(pool, { schema })
    if (opts.migrateOnCreate !== false) {
      await migrateNodePg(nodeDb, { migrationsFolder: MIGRATIONS_FOLDER })
    }
    return {
      db: nodeDb,
      client: {
        driver: 'postgres',
        close: () => pool.end(),
      },
    }
  }

  const client = opts.dataDir ? new PGlite(opts.dataDir) : new PGlite()
  const pgliteDb = drizzlePglite(client, { schema })
  if (opts.migrateOnCreate !== false) {
    await migratePglite(pgliteDb, { migrationsFolder: MIGRATIONS_FOLDER })
  }
  return {
    db: pgliteDb as unknown as Db,
    client: {
      driver: 'pglite',
      close: () => client.close(),
    },
  }
}

export { schema }
