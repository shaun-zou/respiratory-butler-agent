/**
 * 数据库迁移 CLI（staging / 生产运维入口）。
 *
 * 用法：
 *   DATABASE_URL=postgresql://user:pass@host:5432/breath npm run db:migrate
 *   DATABASE_URL=... npm run db:migrate -- --seed        # 迁移后空库写入 30 夜示例种子
 *   npm run db:migrate -- --pglite --data-dir ./.pglite  # 本地 PGlite（默认路径）
 *   npm run db:migrate -- --url postgresql://...         # 不入环境变量，直接传连接串
 *
 * 迁移文件与运行时共用 drizzle/ 目录；重复执行安全（drizzle 迁移表去重）。
 * 连不上目标库时以非 0 退出，便于启动脚本/CI 判失败。
 */

import { sql } from 'drizzle-orm'
import { createDb, resolveDatabaseTarget, type DbDriver } from '@/lib/db/client'
import { ensureSeeded } from '@/lib/db/seed'

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i === -1) return undefined
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : undefined
}

/** 日志里隐藏连接串密码 */
function maskUrl(raw: string): string {
  return raw.replace(/(:\/\/[^:/@]+:)[^@]*@/, '$1***@')
}

async function main(): Promise<void> {
  const url = argValue('--url')
  const dataDir = argValue('--data-dir') ?? process.env.PGLITE_DIR ?? './.pglite'
  const forcePglite = process.argv.includes('--pglite')
  const withSeed = process.argv.includes('--seed')

  const target = resolveDatabaseTarget({ driver: forcePglite ? 'pglite' : undefined, url })
  const driver: DbDriver = target.driver
  console.log(
    `[db:migrate] 目标：${driver}${target.url ? `（${maskUrl(target.url)}）` : `（数据目录 ${dataDir}）`}`,
  )

  const started = Date.now()
  const { db, client } = await createDb({
    driver,
    url: target.url,
    dataDir: driver === 'pglite' ? dataDir : undefined,
    migrateOnCreate: true,
  })

  try {
    const rows = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
    )
    const tables = rows.rows.map((r) => String((r as { table_name: string }).table_name))
    console.log(`[db:migrate] 迁移完成：${tables.length} 张表，用时 ${Date.now() - started}ms`)
    console.log(`[db:migrate] 表：${tables.join(', ')}`)

    if (withSeed) {
      const result = await ensureSeeded(db)
      console.log(
        result.seeded
          ? `[db:migrate] 种子写入 ${result.nights} 夜 / ${result.segments} 段（示例数据，待审核）`
          : `[db:migrate] 已有 ${result.segments} 段数据，跳过种子`,
      )
    }
  } finally {
    await client.close()
  }
}

main().catch((e: unknown) => {
  console.error(`[db:migrate] 失败：${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
