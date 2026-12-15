/**
 * 生产镜像内的迁移入口（纯 JS，standalone 运行时可直接执行）。
 *
 * 与 src/lib/db/client.ts 使用同一份 drizzle/ 迁移与 node-postgres 驱动；
 * 仅用于容器启动前显式迁移（start.sh），本地开发仍可用 `npm run db:migrate`。
 */

import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'

const url = process.env.DATABASE_URL
if (!url) {
  console.log('[migrate] 未设置 DATABASE_URL，跳过（PGlite 由应用启动时迁移）')
  process.exit(0)
}

const pool = new Pool({ connectionString: url, max: 1 })
try {
  const db = drizzle(pool)
  await migrate(db, { migrationsFolder: 'drizzle' })
  const { rows } = await pool.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
  )
  console.log(`[migrate] 迁移完成：public 下 ${rows[0]?.n ?? '?'} 张表`)
} catch (e) {
  console.error(`[migrate] 迁移失败：${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
} finally {
  await pool.end()
}
