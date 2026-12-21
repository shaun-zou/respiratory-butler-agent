/**
 * 数据库回滚演练 CLI（DATA-01 迁移验收：前滚 / 回滚可执行）。
 *
 * 用途（仅本地/演练；生产回滚仍按 docs/staging-runbook.md §6 快照恢复）：
 *   npm run db:rollback -- --file drizzle/rollback/0007_chronic_domain.down.sql
 *   npm run db:rollback -- --file drizzle/rollback/0007_chronic_domain.down.sql --reapply
 *   npm run db:rollback -- --file ... --pglite --data-dir ./.pglite
 *
 * 约束：
 * - 只接受 drizzle/rollback/ 下的 .sql 文件，避免误删业务表；
 * - 按 `--> statement-breakpoint` 拆分逐条执行，整段在事务内，失败整体回滚；
 * - 不修改 drizzle 迁移记录：回滚后如需重新前滚，用 `--reapply` 重放同名 up 迁移（演练），
 *   或按 runbook 从快照恢复（生产）。
 */

import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { sql } from 'drizzle-orm'
import { createDb, resolveDatabaseTarget, type DbDriver } from '@/lib/db/client'

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i === -1) return undefined
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : undefined
}

function maskUrl(raw: string): string {
  return raw.replace(/(:\/\/[^:/@]+:)[^@]*@/, '$1***@')
}

/** 迁移文件拆条：与 drizzle 的 breakpoint 约定一致 */
function splitStatements(raw: string): string[] {
  return raw
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

async function runFile(
  db: Awaited<ReturnType<typeof createDb>>['db'],
  path: string,
): Promise<number> {
  const statements = splitStatements(readFileSync(path, 'utf8'))
  await db.transaction(async (tx) => {
    for (const statement of statements) {
      await tx.execute(sql.raw(statement))
    }
  })
  return statements.length
}

async function tables(db: Awaited<ReturnType<typeof createDb>>['db']): Promise<string[]> {
  const rows = await db.execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  )
  return rows.rows.map((r) => String((r as { table_name: string }).table_name))
}

async function main(): Promise<void> {
  const file = argValue('--file')
  if (!file) {
    throw new Error('缺少 --file drizzle/rollback/<name>.down.sql')
  }
  const rollbackRoot = resolve(process.cwd(), 'drizzle', 'rollback')
  const target = resolve(process.cwd(), file)
  if (!target.startsWith(`${rollbackRoot}${sep}`) || !target.endsWith('.down.sql')) {
    throw new Error(`只允许执行 drizzle/rollback/ 下的 *.down.sql：${file}`)
  }

  const url = argValue('--url')
  const dataDir = argValue('--data-dir') ?? process.env.PGLITE_DIR ?? './.pglite'
  const forcePglite = process.argv.includes('--pglite')
  const reapply = process.argv.includes('--reapply')

  const resolved = resolveDatabaseTarget({ driver: forcePglite ? 'pglite' : undefined, url })
  const driver: DbDriver = resolved.driver
  console.log(
    `[db:rollback] 目标：${driver}${resolved.url ? `（${maskUrl(resolved.url)}）` : `（数据目录 ${dataDir}）`}`,
  )

  const { db, client } = await createDb({
    driver,
    url: resolved.url,
    dataDir: driver === 'pglite' ? dataDir : undefined,
    migrateOnCreate: false,
  })

  try {
    const before = await tables(db)
    const count = await runFile(db, target)
    const after = await tables(db)
    console.log(`[db:rollback] 已执行 ${count} 条语句：${file}`)
    console.log(`[db:rollback] 表数量：${before.length} → ${after.length}`)

    if (reapply) {
      const upPath = target
        .replace(`${sep}rollback${sep}`, sep)
        .replace(/\.down\.sql$/, '.sql')
      const upCount = await runFile(db, upPath)
      const restored = await tables(db)
      console.log(`[db:rollback] 已重放 ${upCount} 条语句：${upPath}`)
      console.log(`[db:rollback] 表数量：${after.length} → ${restored.length}`)
    } else {
      console.log(
        '[db:rollback] 注意：drizzle 迁移记录未回退；重新前滚请用 --reapply 演练，生产回滚走快照恢复。',
      )
    }
  } finally {
    await client.close()
  }
}

main().catch((e: unknown) => {
  console.error(`[db:rollback] 失败：${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
