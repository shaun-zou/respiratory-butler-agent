/**
 * Postgres 驱动真机验证（阶段 1 / 无 Docker 替代路径）。
 *
 * 用 embedded-postgres 在本机拉起真实 PostgreSQL（不需 Docker），验证：
 * 1. drizzle 迁移可在真实 Postgres 上执行（14 张表）；
 * 2. 重复迁移安全（drizzle 迁移表去重）；
 * 3. 种子写入与 jsonb / 时间戳 / 唯一索引在真实驱动下行为正确；
 * 4. 治疗夜口径查询（is_nap=false）与质量分布可读。
 *
 * 用法：npm run verify:pg [-- --port 55432] [-- --keep]
 * 说明：本环境无 Docker，容器层（镜像构建 / compose 编排 / 健康检查指令）只能静态审查，
 *      真实驱动与迁移由本脚本覆盖；对照见 docs/staging-runbook.md §9。
 */

import EmbeddedPostgres from 'embedded-postgres'
import { rmSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { seedDatabase } from '@/lib/db/seed'
import { spo2LinkRecords } from '@/lib/db/schema'
import { decideSpo2Link } from '@/lib/rules/spo2-link'
import { recordSpo2Link } from '@/lib/reports/spo2-link-store'

const PORT = Number(argOf('--port') ?? process.env.PG_PORT ?? 55432)
const DATA_DIR = process.env.PG_DATA_DIR ?? './.pg-verify'
const KEEP = process.argv.includes('--keep')
const VERBOSE = process.env.PG_VERBOSE === '1'
const DB_NAME = 'breath'
const URL = `postgresql://breath:breath@127.0.0.1:${PORT}/${DB_NAME}`

interface Check {
  name: string
  passed: boolean
  detail: string
  ms: number
}

const checks: Check[] = []

function argOf(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  if (i === -1) return undefined
  const v = process.argv[i + 1]
  return v && !v.startsWith('--') ? v : undefined
}

async function run(name: string, fn: () => Promise<string>): Promise<void> {
  const started = Date.now()
  try {
    checks.push({ name, passed: true, detail: await fn(), ms: Date.now() - started })
  } catch (e) {
    checks.push({ name, passed: false, detail: e instanceof Error ? e.message : String(e), ms: Date.now() - started })
  }
}

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message)
}

async function main(): Promise<void> {
  console.log(`[verify:pg] 启动嵌入式 PostgreSQL（端口 ${PORT}，数据目录 ${DATA_DIR}）`)
  rmSync(DATA_DIR, { recursive: true, force: true })
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'breath',
    password: 'breath',
    port: PORT,
    persistent: true,
    // 注：autoRehydrateSymlinks 是 embedded-postgres 18.7 才有的参数；
    // 这里固定在 18.4.0-beta.17（该版本各平台包装备齐全，Windows 上 npm ci 不报缺 darwin 包），故不传。
    onLog: VERBOSE ? (m) => console.log(`  [pg] ${m}`) : () => {},
    onError: (e) => console.error(`  [pg:err] ${e instanceof Error ? e.message : String(e)}`),
  })

  try {
    await pg.initialise()
    await pg.start()
    await pg.createDatabase(DB_NAME)

    const versionClient = pg.getPgClient(DB_NAME)
    await versionClient.connect()
    const version = await versionClient.query('select version() as v')
    await versionClient.end()
    console.log(`[verify:pg] ${String(version.rows[0]?.v ?? 'unknown')}`)

    const created = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: true })
    const { db, client } = created
    try {
      await run('迁移：真实 Postgres 建表', async () => {
        const rows = await db.execute(
          sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
        )
        const tables = rows.rows.map((r) => String((r as { table_name: string }).table_name))
        assert(tables.length >= 14, `只有 ${tables.length} 张表`)
        assert(tables.includes('telemetry_segments'), '缺少 telemetry_segments')
        return `${tables.length} 张表：${tables.slice(0, 6).join(', ')}…`
      })

      await run('迁移：重复执行安全', async () => {
        const again = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: true })
        await again.client.close()
        return '第二次迁移未报错（drizzle 迁移表去重）'
      })

      await run('种子：30 夜写入', async () => {
        const result = await seedDatabase(db)
        assert(result.nights === 30, `夜数 ${result.nights}`)
        assert(result.segments > 60, `段数 ${result.segments}`)
        return `${result.nights} 夜 / ${result.segments} 段；质量 ${JSON.stringify(result.qualityCounts)}`
      })

      await run('查询：治疗夜口径与质量分布', async () => {
        const rows = await db.execute(
          sql`select quality, count(*)::int as n from telemetry_segments where is_nap = false group by quality order by quality`,
        )
        const dist = Object.fromEntries(
          rows.rows.map((r) => [String((r as { quality: string }).quality), Number((r as { n: number }).n)]),
        )
        const nap = await db.execute(sql`select count(*)::int as n from telemetry_segments where is_nap = true`)
        assert(Number((nap.rows[0] as { n: number }).n) === 1, '补觉段应为 1 条')
        assert(Object.keys(dist).length >= 3, `质量档位只有 ${Object.keys(dist).length} 种`)
        return `治疗夜质量分布 ${JSON.stringify(dist)}；补觉 1 条未并入`
      })

      await run('幂等：唯一索引拦截重复段', async () => {
        let blocked = false
        let message = ''
        try {
          await db.execute(
            sql`insert into telemetry_segments (device_sn, model, firmware, night_date, segment_no, start_ts, end_ts, mode, alarm_codes, data_completeness, clock_drift_seconds, source_channel, ingested_at, is_nap, quality, quality_reasons)
                select device_sn, model, firmware, night_date, segment_no, start_ts, end_ts, mode, alarm_codes, data_completeness, clock_drift_seconds, source_channel, ingested_at, is_nap, quality, quality_reasons
                from telemetry_segments limit 1`,
          )
        } catch (e) {
          const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : ''
          message = `${e instanceof Error ? e.message : String(e)} ${cause}`
          blocked = /seg_idem|duplicate key|unique constraint/i.test(message)
        }
        assert(blocked, `重复段未被唯一索引拦截：${message || '插入成功'}`)
        return 'seg_idem 唯一索引生效'
      })
      await run('BE-02 并发去重：两条独立连接同键只落 1 行', async () => {
        const at = new Date()
        at.setHours(10, 0, 0, 0)
        const nightDate = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
        const decision = decideSpo2Link({
          nightDate,
          spo2LowMinutes: 14,
          at,
          channel: 'morning_digest',
          deviceSn: 'PG-VERIFY',
        })
        const input = { decision, deviceSn: 'PG-VERIFY', userId: 'u-verify', nightDate, at }
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const [a, b] = await Promise.all([
            recordSpo2Link(db, input),
            recordSpo2Link(another.db, input),
          ])
          const recorded = [a, b].filter((r) => r.recorded).length
          assert(recorded === 1, `并发落库成功次数应为 1，实际 ${recorded}`)
          const rows = await db.select().from(spo2LinkRecords)
          const mine = rows.filter((r) => r.dedupeKey === decision.dedupeKey)
          assert(mine.length === 1, `并发后同键行数应为 1，实际 ${mine.length}`)
          assert(mine[0]?.delivered === true, '并发落库后应为已触达')
          return `两条连接并发：同键 1 行，recorded=1 次`
        } finally {
          await another.client.close()
        }
      })
    } finally {
      await client.close()
    }
  } finally {
    await pg.stop()
    if (!KEEP) rmSync(DATA_DIR, { recursive: true, force: true })
  }

  console.log('\n── verify:pg ──')
  for (const c of checks) {
    console.log(`${c.passed ? '✅' : '❌'} ${c.name}（${c.ms}ms）：${c.detail}`)
  }
  const passed = checks.filter((c) => c.passed).length
  console.log(`\nPostgres 真机验证：${passed}/${checks.length} 通过（端口 ${PORT}）`)
  if (passed !== checks.length) process.exitCode = 1
}

main().catch((e: unknown) => {
  console.error(`[verify:pg] 失败：${e instanceof Error ? e.message : String(e)}`)
  process.exitCode = 1
})
