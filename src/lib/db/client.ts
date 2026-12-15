/**
 * 数据库客户端。
 *
 * Phase 1 用 PGlite（进程内 Postgres，免 Docker）。
 * Phase 2 换成真实 Postgres 时只需改这里，schema 与查询不变。
 */

import { PGlite } from '@electric-sql/pglite'
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { join } from 'node:path'
import * as schema from '@/lib/db/schema'

export type Db = PgliteDatabase<typeof schema>

/** 迁移目录按进程工作目录解析，避免打包器无法静态分析 import.meta.url */
const MIGRATIONS_FOLDER = join(process.cwd(), 'drizzle')

export interface CreateDbOptions {
  /** 数据目录；缺省为内存库（测试用） */
  dataDir?: string
  /** 是否在创建后执行迁移 */
  migrateOnCreate?: boolean
}

export async function createDb(opts: CreateDbOptions = {}): Promise<{ db: Db; client: PGlite }> {
  const client = opts.dataDir ? new PGlite(opts.dataDir) : new PGlite()
  const db = drizzle(client, { schema })
  if (opts.migrateOnCreate !== false) {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
  }
  return { db, client }
}

export { schema }
