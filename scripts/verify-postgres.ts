/**
 * Postgres 驱动真机验证（阶段 1 / 无 Docker 替代路径）。
 *
 * 用 embedded-postgres 在本机拉起真实 PostgreSQL（不需 Docker），验证：
 * 1. drizzle 迁移可在真实 Postgres 上执行（14 张表）；
 * 2. 重复迁移安全（drizzle 迁移表去重）；
 * 3. 种子写入与 jsonb / 时间戳 / 唯一索引在真实驱动下行为正确；
 * 4. 治疗夜口径查询（is_nap=false）与质量分布可读；
 * 5. BE-02 联动落库：双连接并发同键只落 1 行（唯一索引兜底）；
 * 6. BE-02 升级路径：旧 0005 库（普通索引 + 重复行）跑 0006 后收敛为唯一索引。
 *
 * 用法：npm run verify:pg [-- --port 55432] [-- --keep]
 * 说明：本环境无 Docker，容器层（镜像构建 / compose 编排 / 健康检查指令）只能静态审查，
 *      真实驱动与迁移由本脚本覆盖；对照见 docs/staging-runbook.md §9。
 */

import EmbeddedPostgres from 'embedded-postgres'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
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
const UPGRADE_DB = 'breath_upgrade'
const URL = `postgresql://breath:breath@127.0.0.1:${PORT}/${DB_NAME}`

/** 8ccd1d8 版 0005（复核前）：普通复合索引、无唯一约束，用于复刻待升级的旧库 */
const OLD_0005_SQL = `create table "spo2_link_records" (
  "id" serial primary key not null,
  "user_id" text not null,
  "device_sn" text not null,
  "night_date" text not null,
  "dedupe_key" text not null,
  "rule_id" text not null,
  "alert_level" text not null,
  "surface" text not null,
  "status" text not null,
  "delivered" boolean not null,
  "minutes" integer not null,
  "decided_at" timestamp with time zone not null,
  "created_at" timestamp with time zone default now() not null
);
create index "spo2_link_key_decided" on "spo2_link_records" using btree ("dedupe_key","decided_at");
create index "spo2_link_device_night" on "spo2_link_records" using btree ("device_sn","night_date");`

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
        // 全新库也必须有 0006 的联动唯一索引（并发去重兜底）
        const freshIdx = await db.execute(
          sql`select indexname, indexdef from pg_indexes where tablename = 'spo2_link_records'`,
        )
        const freshDefs = freshIdx.rows.map((r) => String((r as { indexdef: string }).indexdef))
        assert(freshDefs.some((d) => /unique/i.test(d) && /dedupe_key/i.test(d)), '全新库缺少 spo2_link_dedupe 唯一索引')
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
      await run('BE-02 升级路径：旧 0005 库补齐唯一索引并清理重复（0006）', async () => {
        // 复刻「已跑过旧 0005」的库：旧普通索引 + 同键重复行 + 迁移表停在 0005，
        // 再让 drizzle 对同一数据目录继续迁移，验证 0006 的清理与索引收敛。
        await pg.createDatabase(UPGRADE_DB)
        const upUrl = `postgresql://breath:breath@127.0.0.1:${PORT}/${UPGRADE_DB}`
        const old = pg.getPgClient(UPGRADE_DB)
        await old.connect()
        try {
          await old.query(OLD_0005_SQL)
          await old.query(
            `create schema if not exists "drizzle";
             create table if not exists "drizzle"."__drizzle_migrations" (id serial primary key, hash text not null, created_at bigint);`,
          )
          const journal = JSON.parse(readFileSync(join('drizzle', 'meta', '_journal.json'), 'utf8')) as {
            entries: { idx: number; when: number }[]
          }
          for (const entry of journal.entries.filter((e) => e.idx <= 5)) {
            await old.query(`insert into "drizzle"."__drizzle_migrations" (hash, created_at) values ($1, $2)`, [
              `legacy-${entry.idx}`,
              entry.when,
            ])
          }
          await old.query(
            `insert into "spo2_link_records"
               ("user_id","device_sn","night_date","dedupe_key","rule_id","alert_level","surface","status","delivered","minutes","decided_at")
             values
               ('u-seed-1','OLD-DEV','2026-01-05','OLD-DEV|2026-01-05|spo2_low','AR-09','LA-3','night_record_only','night_record_only',false,14,'2026-01-05T02:00:00+08:00'),
               ('u-seed-1','OLD-DEV','2026-01-05','OLD-DEV|2026-01-05|spo2_low','AR-09','LA-3','day_chat','linked',true,14,'2026-01-05T09:00:00+08:00')`,
          )
        } finally {
          await old.end()
        }

        const upgraded = await createDb({ driver: 'postgres', url: upUrl, migrateOnCreate: true })
        try {
          const rows = await upgraded.db.execute(
            sql`select dedupe_key, delivered, count(*) over () as n from spo2_link_records where dedupe_key = 'OLD-DEV|2026-01-05|spo2_low'`,
          )
          assert(rows.rows.length === 1, `升级后同键行数应为 1，实际 ${rows.rows.length}`)
          assert((rows.rows[0] as { delivered: boolean }).delivered === true, '升级后应保留 delivered=true 的那条')

          const idx = await upgraded.db.execute(
            sql`select indexname, indexdef from pg_indexes where tablename = 'spo2_link_records'`,
          )
          const defs = idx.rows.map((r) => `${String((r as { indexname: string }).indexname)}:${String((r as { indexdef: string }).indexdef)}`)
          assert(defs.some((d) => d.startsWith('spo2_link_dedupe:') && /unique/i.test(d)), `缺少唯一索引：${defs.join(' | ')}`)
          assert(!defs.some((d) => d.startsWith('spo2_link_key_decided:')), '旧普通索引未清理')

          let blocked = false
          try {
            await upgraded.db.execute(
              sql`insert into spo2_link_records ("user_id","device_sn","night_date","dedupe_key","rule_id","alert_level","surface","status","delivered","minutes","decided_at")
                  values ('u-seed-1','OLD-DEV','2026-01-05','OLD-DEV|2026-01-05|spo2_low','AR-09','LA-3','day_chat','linked',true,14,now())`,
            )
          } catch {
            blocked = true
          }
          assert(blocked, '升级后同键插入未被唯一索引拦截')
          return '旧 0005 库 → 0006：重复清理 2→1（保留 delivered=true），唯一索引生效'
        } finally {
          await upgraded.client.close()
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
