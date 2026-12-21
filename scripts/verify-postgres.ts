/**
 * Postgres 驱动真机验证（阶段 1 / 无 Docker 替代路径）。
 *
 * 用 embedded-postgres 在本机拉起真实 PostgreSQL（不需 Docker），验证：
 * 1. drizzle 迁移可在真实 Postgres 上执行（28 张表）；
 * 2. 重复迁移安全（drizzle 迁移表去重）；
 * 3. 种子写入与 jsonb / 时间戳 / 唯一索引在真实驱动下行为正确；
 * 4. 种子并发首请：两条连接同时写空库不撞 users_pkey，且只落一份（M2-2 收口 P1）；
 * 5. 治疗夜口径查询（is_nap=false）与质量分布可读；
 * 6. BE-02 联动落库：双连接并发同键只落 1 行（唯一索引兜底）；
 * 7. BE-02 升级路径：旧 0005 库（普通索引 + 重复行）跑 0006 后收敛为唯一索引；
 * 8. DATA-01 慢病三表迁移、标签/计划/随访记录幂等与回滚演练（down → up 可重放）；
 * 9. RE-03 提醒频控表/配额槽位/抑制原因列迁移、夜间只落库（含 AR-21 不穿透与重放原因）、
 *    双连接交替不同键只发 2 条 LA-2 与 1 条 LA-4（串行语义 + 唯一约束，非多进程并行），
 *    以及 0010 → 0009 → 0008 回滚演练；
 * 10. BE-08 有效静默（固定夜间 ∪ 自定义，只能加严）与跨设备同键并发（无新增表，复用 RE-03 表结构）。
 * 11. DATA-03 生活方式五表 + 体重序列表迁移、唯一索引/CHECK、因素/计划/微任务/打卡/归因幂等、
 *     双连接并发同键只落 1 行，以及 0013 → 0012 → 0011 回滚演练（down → up 可重放）；
 * 12. BE-07 服务：计划恢复指定版本、体重序列幂等、断签确认留痕，0013 的 ack 表/唯一索引/CHECK
 *     与 `revision_history` 列。
 *
 * 用法：npm run verify:pg [-- --port 55432] [-- --keep]
 * 说明：本环境无 Docker，容器层（镜像构建 / compose 编排 / 健康检查指令）只能静态审查，
 *      真实驱动与迁移由本脚本覆盖；对照见 docs/staging-runbook.md §9。
 */

import EmbeddedPostgres from 'embedded-postgres'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { SEED_USER_ID, ensureSeeded, seedDatabase } from '@/lib/db/seed'
import { spo2LinkRecords } from '@/lib/db/schema'
import { decideSpo2Link } from '@/lib/rules/spo2-link'
import { recordSpo2Link } from '@/lib/reports/spo2-link-store'
import { importChronicTags, listChronicTags } from '@/lib/chronic/tags'
import {
  listFollowUpPlans,
  listFollowUpRecords,
  saveFollowUpRecord,
  upsertFollowUpPlan,
} from '@/lib/chronic/follow-up'
import { loadFollowUpWindow } from '@/lib/chronic/follow-up-input'
import { dispatchReminder, loadReminderCounts } from '@/lib/monitor/reminder-dispatch-store'
import { dispatchNotification } from '@/lib/monitor/notification-quota'
import { listLifestyleFactors, saveLifestyleFactors } from '@/lib/lifestyle/factors'
import {
  loadLifestylePlanBundle,
  saveLifestylePlan,
  setLifestylePlanStatus,
} from '@/lib/lifestyle/plans'
import { recordLifestyleCheckin } from '@/lib/lifestyle/checkins'
import { saveLifestyleAttribution } from '@/lib/lifestyle/attributions'
import { listWeightSeries, recordWeight } from '@/lib/lifestyle/weights'
import { selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import {
  adjustLifestylePlan,
  generateLifestylePlan,
  restorePlanService,
  setTaskStatusService,
} from '@/lib/lifestyle/plan-service'
import {
  acknowledgeLifestyleEngagement,
  checkinLifestyleTask,
} from '@/lib/lifestyle/checkin-service'
import { dispatchLifestyleTip } from '@/lib/lifestyle/tip-service'
import { saveLifestyleAttributionView } from '@/lib/lifestyle/attribution-service'

const PORT = Number(argOf('--port') ?? process.env.PG_PORT ?? 55432)
const DATA_DIR = process.env.PG_DATA_DIR ?? './.pg-verify'
const KEEP = process.argv.includes('--keep')
const VERBOSE = process.env.PG_VERBOSE === '1'
const DB_NAME = 'breath'
const UPGRADE_DB = 'breath_upgrade'
const SEED_RACE_DB = 'breath_seed_race'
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

/** 按 drizzle breakpoint 逐条执行 SQL 文件（DATA-01 回滚演练用） */
async function runSqlFile(db: Db, path: string): Promise<number> {
  const statements = readFileSync(path, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s !== '')
  for (const statement of statements) {
    await db.execute(sql.raw(statement))
  }
  return statements.length
}

async function publicTables(db: Db): Promise<string[]> {
  const rows = await db.execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  )
  return rows.rows.map((r) => String((r as { table_name: string }).table_name))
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
        assert(tables.length === 28, `表数量应为 28，实际 ${tables.length}`)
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

      await run('种子并发首请：两条连接同时写空库，不撞 users_pkey 且只落一份', async () => {
        // M2-2 收口 P1：空库并发首请时，多条连接都可能「count=0 → 写种子」。
        // 单飞只在进程内生效，跨连接 / 跨进程靠唯一键冲突幂等兜底，这里用两条真实连接验证。
        await pg.createDatabase(SEED_RACE_DB)
        const raceUrl = `postgresql://breath:breath@127.0.0.1:${PORT}/${SEED_RACE_DB}`
        const first = await createDb({ driver: 'postgres', url: raceUrl, migrateOnCreate: true })
        const second = await createDb({ driver: 'postgres', url: raceUrl, migrateOnCreate: false })
        try {
          const settled = await Promise.allSettled([ensureSeeded(first.db), ensureSeeded(second.db)])
          const rejected = settled
            .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
            .map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason)))
          assert(rejected.length === 0, `并发首请出现失败：${rejected.join(' | ')}`)

          const users = await first.db.execute(
            sql`select count(*)::int as n from users where id = ${SEED_USER_ID}`,
          )
          assert(Number((users.rows[0] as { n: number }).n) === 1, '并发首请后种子用户应为 1 行')
          const devices = await first.db.execute(sql`select count(*)::int as n from devices`)
          assert(Number((devices.rows[0] as { n: number }).n) === 1, '并发首请后种子设备应为 1 行')

          const segments = await first.db.execute(
            sql`select count(*)::int as total,
                       count(distinct (device_sn, night_date, segment_no, is_nap))::int as distinct_total
                from telemetry_segments`,
          )
          const counts = segments.rows[0] as { total: number; distinct_total: number }
          assert(counts.total > 60, `并发首请后段数应大于 60，实际 ${counts.total}`)
          assert(counts.total === counts.distinct_total, `并发首请后出现重复段：${JSON.stringify(counts)}`)
          return `两连接并发首请均成功；用户 / 设备各 1 行，${counts.total} 段无重复`
        } finally {
          await first.client.close()
          await second.client.close()
        }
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
      await run('DATA-01 迁移：慢病三表与唯一索引', async () => {
        const names = await publicTables(db)
        for (const table of ['chronic_tags', 'follow_up_plans', 'follow_up_records']) {
          assert(names.includes(table), `缺少 ${table}`)
        }
        const rows = await db.execute(
          sql`select indexname, indexdef from pg_indexes
              where tablename in ('chronic_tags','follow_up_plans','follow_up_records')`,
        )
        const defs = rows.rows.map((r) => `${String((r as { indexname: string }).indexname)}:${String((r as { indexdef: string }).indexdef)}`)
        assert(defs.some((d) => d.startsWith('chronic_tag_user_tag:') && /unique/i.test(d)), '缺少标签唯一索引')
        assert(defs.some((d) => d.startsWith('follow_up_plan_user_key:') && /unique/i.test(d)), '缺少计划唯一索引')
        assert(defs.some((d) => d.startsWith('follow_up_record_plan_due:') && /unique/i.test(d)), '缺少随访记录唯一索引')
        return `${names.length} 张表；慢病三表与 3 个唯一索引就绪`
      })

      await run('DATA-01 幂等：标签/计划/随访记录重复写入不新增行', async () => {
        const tags = [
          { tag: 'hypertension' as const, status: 'candidate' as const, source: 'self_report' as const },
          { tag: 'diabetes' as const, status: 'candidate' as const, source: 'self_report' as const },
        ]
        const first = await importChronicTags(db, 'u-data01', tags)
        assert(first.inserted === 2, `首次应写入 2 条，实际 ${first.inserted}`)
        const second = await importChronicTags(db, 'u-data01', tags)
        assert(
          second.inserted === 0 && second.updated === 0 && second.unchanged === 2,
          `重复导入应为 unchanged=2，实际 ${JSON.stringify(second)}`,
        )
        const confirmed = await importChronicTags(db, 'u-data01', [
          { tag: 'hypertension', status: 'confirmed', source: 'self_report' },
          { tag: 'diabetes', status: 'candidate', source: 'self_report' },
        ])
        assert(confirmed.counts.confirmed === 1, `应有 1 个已确认标签，实际 ${JSON.stringify(confirmed.counts)}`)

        const planInput = {
          planKey: 'general',
          owner: 'agent' as const,
          channel: 'in_app' as const,
          cadenceDays: 30,
          contentItems: ['adherence', 'symptoms'] as const,
        }
        const plan1 = await upsertFollowUpPlan(db, 'u-data01', { ...planInput, contentItems: [...planInput.contentItems] })
        const plan2 = await upsertFollowUpPlan(db, 'u-data01', { ...planInput, contentItems: [...planInput.contentItems] })
        assert(plan1.action === 'inserted' && plan2.action === 'unchanged', `计划幂等失败：${plan1.action}/${plan2.action}`)
        assert(plan2.plan.revision === 1, `重复写入不应升 revision，实际 ${plan2.plan.revision}`)

        const rec1 = await saveFollowUpRecord(db, {
          userId: 'u-data01',
          planId: plan1.plan.id,
          dueDate: '2026-12-31',
          status: 'pending',
          answers: [],
        })
        const rec2 = await saveFollowUpRecord(db, {
          userId: 'u-data01',
          planId: plan1.plan.id,
          dueDate: '2026-12-31',
          status: 'completed',
          answers: [{ question: '这段时间症状有变化吗？', answer: '没有明显变化' }],
        })
        assert(rec1.created && !rec2.created, '随访记录重复写入应复用同一行')
        const records = await listFollowUpRecords(db, 'u-data01')
        assert(records.length === 1, `随访记录应为 1 行，实际 ${records.length}`)
        const plans = await listFollowUpPlans(db, 'u-data01')
        assert(plans.length === 1, `随访计划应为 1 行，实际 ${plans.length}`)
        const stored = await listChronicTags(db, 'u-data01')
        assert(stored.length === 2, `标签应为 2 行，实际 ${stored.length}`)
        return '标签 2 行、计划 1 行、随访记录 1 行；重复导入 unchanged'
      })

      await run('DATA-01 并发：10 并发同键标签导入全部成功且只落 1 行', async () => {
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const tasks = Array.from({ length: 10 }, (_, i) =>
            importChronicTags(i % 2 === 0 ? db : another.db, 'u-data01-conc', [
              { tag: 'copd', status: 'candidate', source: 'self_report' },
            ]),
          )
          const results = await Promise.all(tasks)
          assert(results.length === 10, `并发成功数应为 10，实际 ${results.length}`)
          const rows = await db.execute(
            sql`select count(*)::int as n from chronic_tags where user_id = 'u-data01-conc'`,
          )
          const n = Number((rows.rows[0] as { n: number }).n)
          assert(n === 1, `并发后标签行数应为 1，实际 ${n}`)
          return '10 并发（两条连接）全部成功；表 1 行'
        } finally {
          await another.client.close()
        }
      })

      await run('DATA-01 并发：10 并发同键计划写入全部成功且只落 1 行', async () => {
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const tasks = Array.from({ length: 10 }, (_, i) =>
            upsertFollowUpPlan(i % 2 === 0 ? db : another.db, 'u-data01-conc', {
              planKey: 'general',
              owner: 'agent',
              channel: 'in_app',
              cadenceDays: 30,
              contentItems: ['adherence', 'symptoms'],
            }),
          )
          const results = await Promise.all(tasks)
          assert(results.length === 10, `并发成功数应为 10，实际 ${results.length}`)
          const rows = await db.execute(
            sql`select count(*)::int as n from follow_up_plans where user_id = 'u-data01-conc'`,
          )
          const n = Number((rows.rows[0] as { n: number }).n)
          assert(n === 1, `并发后计划行数应为 1，实际 ${n}`)
          return '10 并发（两条连接）全部成功；表 1 行'
        } finally {
          await another.client.close()
        }
      })

      await run('DATA-01 并发：10 并发同键随访记录写入全部成功且只落 1 行', async () => {
        const plans = await listFollowUpPlans(db, 'u-data01-conc')
        assert(plans.length === 1, `并发后计划应为 1 行，实际 ${plans.length}`)
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const tasks = Array.from({ length: 10 }, (_, i) =>
            saveFollowUpRecord(i % 2 === 0 ? db : another.db, {
              userId: 'u-data01-conc',
              planId: plans[0]!.id,
              dueDate: '2026-12-31',
              status: 'pending',
              answers: [],
            }),
          )
          const results = await Promise.all(tasks)
          assert(results.length === 10, `并发成功数应为 10，实际 ${results.length}`)
          const rows = await db.execute(
            sql`select count(*)::int as n from follow_up_records where plan_id = ${plans[0]!.id} and due_date = '2026-12-31'`,
          )
          const n = Number((rows.rows[0] as { n: number }).n)
          assert(n === 1, `并发后随访记录应为 1 行，实际 ${n}`)
          return '10 并发（两条连接）全部成功；表 1 行'
        } finally {
          await another.client.close()
        }
      })

      await run('DATA-01 随访输入窗：14 晚口径与 DQ 排除', async () => {
        const window = await loadFollowUpWindow(db, { userId: SEED_USER_ID })
        assert(window.windowNights === 14, `窗口应为 14，实际 ${window.windowNights}`)
        assert(window.sampledNights === 14, `应纳 14 晚，实际 ${window.sampledNights}`)
        assert(window.usableNights === 11, `有效晚数应为 11，实际 ${window.usableNights}`)
        assert(window.excludedNights === 3, `排除晚数应为 3，实际 ${window.excludedNights}`)
        assert(window.status === 'insufficient_sample', `状态应为 insufficient_sample，实际 ${window.status}`)
        assert(window.range !== null, '有样本时区间不应为 null')
        return `${window.range!.from} 至 ${window.range!.to}：有效 ${window.usableNights}/14，排除 ${window.excludedNights}`
      })

      await run('DATA-03 迁移：生活方式六表、唯一索引与 CHECK', async () => {
        const names = await publicTables(db)
        for (const table of [
          'lifestyle_factors',
          'lifestyle_plans',
          'lifestyle_tasks',
          'lifestyle_checkins',
          'lifestyle_attributions',
          'lifestyle_weight_records',
        ]) {
          assert(names.includes(table), `缺少 ${table}`)
        }
        const rows = await db.execute(
          sql`select indexname, indexdef from pg_indexes
              where tablename in ('lifestyle_factors','lifestyle_plans','lifestyle_tasks','lifestyle_checkins','lifestyle_attributions','lifestyle_weight_records')`,
        )
        const defs = rows.rows.map(
          (r) => `${String((r as { indexname: string }).indexname)}:${String((r as { indexdef: string }).indexdef)}`,
        )
        for (const index of [
          'lifestyle_factor_user_factor',
          'lifestyle_plan_user_week',
          'lifestyle_task_plan_revision_key',
          'lifestyle_checkin_task_date',
          'lifestyle_attribution_key',
          'lifestyle_weight_user_date_source',
        ]) {
          assert(
            defs.some((d) => d.startsWith(`${index}:`) && /unique/i.test(d)),
            `缺少唯一索引 ${index}：${defs.join(' | ')}`,
          )
        }
        const constraints = await db.execute(
          sql`select table_name, constraint_name from information_schema.table_constraints
              where table_name in ('lifestyle_plans','lifestyle_tasks','lifestyle_weight_records')
                and constraint_type = 'CHECK'`,
        )
        const checkNames = constraints.rows.map(
          (r) => String((r as { constraint_name: string }).constraint_name),
        )
        for (const check of [
          'lifestyle_plan_task_count_check',
          'lifestyle_plan_ability_level_check',
          'lifestyle_task_ability_level_check',
          'lifestyle_weight_kg_check',
        ]) {
          assert(checkNames.includes(check), `缺少 CHECK ${check}：${checkNames.join(',')}`)
        }
        return `${names.length} 张表；六表 + 6 个唯一索引 + 4 个 CHECK 就绪`
      })

      await run('BE-07 0013：询问确认表/唯一索引/CHECK 与计划版本历史列', async () => {
        const names = await publicTables(db)
        assert(names.includes('lifestyle_engagement_acks'), '缺少 lifestyle_engagement_acks')
        const cols = await db.execute(
          sql`select column_name from information_schema.columns
              where table_name = 'lifestyle_plans' and column_name = 'revision_history'`,
        )
        assert(cols.rows.length === 1, 'lifestyle_plans 缺少 revision_history 列')
        const indexes = await db.execute(
          sql`select indexname, indexdef from pg_indexes where tablename = 'lifestyle_engagement_acks'`,
        )
        const defs = indexes.rows.map(
          (row) =>
            `${String((row as { indexname: string }).indexname)}:${String((row as { indexdef: string }).indexdef)}`,
        )
        assert(
          defs.some(
            (item) =>
              item.startsWith('lifestyle_ack_user_plan_revision_kind:') && /unique/i.test(item),
          ),
          `缺少 ack 唯一索引：${defs.join(' | ')}`,
        )
        const checks = await db.execute(
          sql`select constraint_name from information_schema.table_constraints
              where table_name = 'lifestyle_engagement_acks' and constraint_type = 'CHECK'`,
        )
        assert(
          checks.rows
            .map((row) => String((row as { constraint_name: string }).constraint_name))
            .includes('lifestyle_ack_kind_check'),
          '缺少 lifestyle_ack_kind_check',
        )
        return 'ack 表 + 唯一索引 + kind CHECK + revision_history 列就绪'
      })

      await run('DATA-03 幂等：因素/计划/微任务/打卡/归因重复写入不新增', async () => {
        const userId = 'u-data03'
        const factorInput = {
          factor: 'position' as const,
          role: 'primary' as const,
          signal: 'present' as const,
          evidenceNights: 4,
          actionable: true,
          rank: 1,
          selectionReason: '仰卧段事件更多',
          source: 'device' as const,
        }
        const f1 = await saveLifestyleFactors(db, userId, [factorInput])
        const f2 = await saveLifestyleFactors(db, userId, [factorInput])
        assert(f1.inserted === 1 && f2.unchanged === 1, `因素幂等失败：${f1.inserted}/${f2.unchanged}`)

        const planInput = {
          weekStart: '2026-12-21',
          primaryFactor: 'position' as const,
          observationFactors: [],
          abilityLevel: 1,
          tasks: [
            {
              taskKey: 'position-l1',
              factor: 'position' as const,
              actionText: '睡前靠背垫',
              abilityLevel: 1,
              timeAnchor: 'before_bed' as const,
            },
            {
              taskKey: 'position-l2',
              factor: 'position' as const,
              actionText: '前 2 小时侧卧',
              abilityLevel: 2,
              timeAnchor: 'after_device_off' as const,
            },
          ],
        }
        const p1 = await saveLifestylePlan(db, userId, planInput)
        const p2 = await saveLifestylePlan(db, userId, planInput)
        assert(p1.action === 'inserted' && p2.action === 'unchanged', `计划幂等失败：${p1.action}/${p2.action}`)
        assert(p1.plan.taskCount === 2 && p1.tasks.length === 2, '计划应写 2 个微任务')

        const c1 = await recordLifestyleCheckin(db, {
          userId,
          taskId: p1.tasks[0]!.id,
          checkinDate: '2026-12-21',
          status: 'done',
          evidenceStatus: 'consistent',
          feedback: '侧卧占比上升',
        })
        const c2 = await recordLifestyleCheckin(db, {
          userId,
          taskId: p1.tasks[0]!.id,
          checkinDate: '2026-12-21',
          status: 'done',
          evidenceStatus: 'consistent',
          feedback: '侧卧占比上升',
        })
        assert(c1.action === 'inserted' && c2.action === 'unchanged', `打卡幂等失败：${c1.action}/${c2.action}`)

        const attrInput = {
          userId,
          planId: p1.plan.id,
          factor: 'position' as const,
          periodStart: '2026-12-21',
          periodEnd: '2027-01-03',
          execution: { doneCount: 5 },
          intermediateMetrics: { sideSleepShare: 0.42 },
          resultMetrics: { ahi: 7.2 },
          sampleNights: 6,
          executionWeeks: 2,
          comparable: true,
          confounders: [] as string[],
          conclusion: 'observed' as const,
          nextAction: 'continue' as const,
        }
        const a1 = await saveLifestyleAttribution(db, attrInput)
        const a2 = await saveLifestyleAttribution(db, attrInput)
        assert(a1.action === 'inserted' && a2.action === 'unchanged', `归因幂等失败：${a1.action}/${a2.action}`)
        assert(a1.attribution.notCausal === true, '归因必须固定 not_causal=true')

        const paused = await setLifestylePlanStatus(db, {
          userId,
          weekStart: '2026-12-21',
          status: 'paused',
          reason: '用户要求暂停',
        })
        assert(paused.plan.status === 'paused' && paused.plan.revision === 1, '状态变更不应升 revision')
        const bundle = await loadLifestylePlanBundle(db, { userId, weekStart: '2026-12-21' })
        assert(bundle!.currentTasks.length === 2, `暂停后当前任务应仍为 2，实际 ${bundle!.currentTasks.length}`)
        assert(bundle!.checkins.length === 1, `历史打卡应保留 1 条，实际 ${bundle!.checkins.length}`)
        const factors = await listLifestyleFactors(db, userId)
        assert(factors.length === 1, `因素应 1 行，实际 ${factors.length}`)
        return '因素 1 行、计划 1 行（2 任务）、打卡 1 行、归因 1 行；重复写入 unchanged'
      })

      await run('DATA-03 并发：双连接同键因素/计划/打卡/归因只落 1 行', async () => {
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const factorTasks = Array.from({ length: 10 }, (_, i) =>
            saveLifestyleFactors(i % 2 === 0 ? db : another.db, 'u-data03-conc', [
              { factor: 'weight', role: 'observation', signal: 'present', evidenceNights: 3 },
            ]),
          )
          const factorResults = await Promise.all(factorTasks)
          assert(factorResults.length === 10, `因素并发成功数应为 10，实际 ${factorResults.length}`)

          const planInput = {
            weekStart: '2026-12-21',
            primaryFactor: 'position' as const,
            observationFactors: [],
            tasks: [
              {
                taskKey: 'position-l1',
                factor: 'position' as const,
                actionText: '睡前靠背垫',
                abilityLevel: 1,
              },
            ],
          }
          const planResults = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              saveLifestylePlan(i % 2 === 0 ? db : another.db, 'u-data03-conc', planInput),
            ),
          )
          assert(planResults.length === 10, `计划并发成功数应为 10，实际 ${planResults.length}`)
          const plan = planResults[0]!.plan
          const taskId = planResults[0]!.tasks[0]!.id

          const checkinResults = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              recordLifestyleCheckin(i % 2 === 0 ? db : another.db, {
                userId: 'u-data03-conc',
                taskId,
                checkinDate: '2026-12-21',
                status: 'done',
              }),
            ),
          )
          assert(checkinResults.length === 10, `打卡并发成功数应为 10，实际 ${checkinResults.length}`)

          const attrResults = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              saveLifestyleAttribution(i % 2 === 0 ? db : another.db, {
                userId: 'u-data03-conc',
                planId: plan.id,
                factor: 'position',
                periodStart: '2026-12-21',
                periodEnd: '2027-01-03',
                sampleNights: 6,
                conclusion: 'observed',
              }),
            ),
          )
          assert(attrResults.length === 10, `归因并发成功数应为 10，实际 ${attrResults.length}`)

          const counts = await db.execute(
            sql`select
                  (select count(*)::int from lifestyle_factors where user_id = 'u-data03-conc') as factors,
                  (select count(*)::int from lifestyle_plans where user_id = 'u-data03-conc') as plans,
                  (select count(*)::int from lifestyle_tasks where user_id = 'u-data03-conc') as tasks,
                  (select count(*)::int from lifestyle_checkins where user_id = 'u-data03-conc') as checkins,
                  (select count(*)::int from lifestyle_attributions where user_id = 'u-data03-conc') as attributions`,
          )
          const row = counts.rows[0] as Record<string, number>
          assert(Number(row.factors) === 1, `并发后因素应为 1，实际 ${row.factors}`)
          assert(Number(row.plans) === 1, `并发后计划应为 1，实际 ${row.plans}`)
          assert(Number(row.tasks) === 1, `并发后任务应为 1，实际 ${row.tasks}`)
          assert(Number(row.checkins) === 1, `并发后打卡应为 1，实际 ${row.checkins}`)
          assert(Number(row.attributions) === 1, `并发后归因应为 1，实际 ${row.attributions}`)
          return '10 并发（两条连接）：因素/计划/任务/打卡/归因各 1 行'
        } finally {
          await another.client.close()
        }
      })

      await run('DATA-03 体重序列：幂等、连续 4 周回放、双连接并发只落 1 行', async () => {
        const userId = 'u-data03-weight'
        const first = await recordWeight(db, {
          userId,
          measuredDate: '2026-12-21',
          weightKg: 80.5,
          source: 'manual',
        })
        const same = await recordWeight(db, {
          userId,
          measuredDate: '2026-12-21',
          weightKg: 80.5,
          source: 'manual',
        })
        const corrected = await recordWeight(db, {
          userId,
          measuredDate: '2026-12-21',
          weightKg: 81.2,
          source: 'manual',
        })
        assert(first.action === 'inserted', `首次体重应 inserted，实际 ${first.action}`)
        assert(same.action === 'unchanged', `同值重复应 unchanged，实际 ${same.action}`)
        assert(corrected.action === 'updated', `数值更正应 updated，实际 ${corrected.action}`)

        const seriesUser = 'u-data03-weight-series'
        const points = [
          { measuredDate: '2026-11-23', weightKg: 80.2 },
          { measuredDate: '2026-11-30', weightKg: 80.9 },
          { measuredDate: '2026-12-07', weightKg: 81.6 },
          { measuredDate: '2026-12-14', weightKg: 82.4 },
        ]
        for (const point of points) {
          await recordWeight(db, { userId: seriesUser, ...point, source: 'manual' })
        }
        const series = await listWeightSeries(db, { userId: seriesUser })
        assert(series.length === 4, `体重序列应为 4 行，实际 ${series.length}`)
        const rising = series.every(
          (row, index) => index === 0 || (row.weightKg ?? 0) > (series[index - 1]!.weightKg ?? 0),
        )
        assert(rising, `体重序列应连续上升：${JSON.stringify(series.map((r) => r.weightKg))}`)

        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const results = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              recordWeight(i % 2 === 0 ? db : another.db, {
                userId: 'u-data03-weight-conc',
                measuredDate: '2026-12-21',
                weightKg: 82.3,
                source: 'manual',
              }),
            ),
          )
          assert(results.length === 10, `体重并发成功数应为 10，实际 ${results.length}`)
          const rows = await db.execute(
            sql`select count(*)::int as n from lifestyle_weight_records where user_id = 'u-data03-weight-conc'`,
          )
          const n = Number((rows.rows[0] as { n: number }).n)
          assert(n === 1, `并发后体重行数应为 1，实际 ${n}`)
        } finally {
          await another.client.close()
        }
        return '同日同来源 unchanged/updated；4 周序列连续上升；10 并发（两条连接）1 行'
      })

      await run('RE-03 迁移：提醒频控表、配额槽位、抑制原因列与唯一索引', async () => {
        const names = await publicTables(db)
        assert(names.includes('reminder_dispatch_records'), '缺少 reminder_dispatch_records')
        assert(names.includes('reminder_quota_slots'), '缺少 reminder_quota_slots')
        const columns = await db.execute(
          sql`select column_name from information_schema.columns
              where table_name = 'reminder_dispatch_records'`,
        )
        const cols = columns.rows.map((r) => String((r as { column_name: string }).column_name))
        assert(cols.includes('suppress_reason'), `0008/0010 后缺少 suppress_reason 列：${cols.join(',')}`)
        const rows = await db.execute(
          sql`select indexname, indexdef from pg_indexes
              where tablename in ('reminder_dispatch_records','reminder_quota_slots')`,
        )
        const defs = rows.rows.map(
          (r) => `${String((r as { indexname: string }).indexname)}:${String((r as { indexdef: string }).indexdef)}`,
        )
        assert(
          defs.some((d) => d.startsWith('reminder_dispatch_dedupe:') && /unique/i.test(d)),
          `缺少提醒去重唯一索引：${defs.join(' | ')}`,
        )
        assert(
          defs.some((d) => d.startsWith('reminder_quota_slot_unique:') && /unique/i.test(d)),
          `缺少配额槽位唯一索引：${defs.join(' | ')}`,
        )
        return `表 2 + 唯一索引 2 + suppress_reason 列（共 ${names.length} 张表）`
      })

      await run('RE-03 夜间只落库：AR-09 静默、AR-21 不穿透（真实驱动）', async () => {
        const req = {
          userId: 'u-re03-pg',
          level: 'LA-3' as const,
          type: 'spo2_drop',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 2, 0),
          quality: 'A' as const,
        }
        const first = await dispatchReminder(db, req)
        assert(first.decision.suppressReason === 'silent', `夜间应为 silent，实际 ${first.decision.suppressReason}`)
        assert(first.record.decision === 'recorded', `夜间应只落库，实际 ${first.record.decision}`)
        const replay = await dispatchReminder(db, req)
        assert(replay.record.duplicate === true, '重复请求应标 duplicate')
        const param = await dispatchReminder(db, {
          userId: 'u-re03-pg',
          level: 'LA-4',
          type: 'param_request',
          reason: 'PARAM_REQUEST',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 3, 0),
          quality: 'A',
        })
        assert(
          param.decision.suppressReason === 'not_penetrable',
          `AR-21 夜间不应穿透，实际 ${param.decision.suppressReason}`,
        )
        // P2-1：抑制原因落库，重放按落库原因回放（not_penetrable 不回落成 silent）
        const stored = await db.execute(
          sql`select alert_type, decision, suppress_reason from reminder_dispatch_records
              where user_id = 'u-re03-pg' order by alert_type`,
        )
        const byType = new Map(
          stored.rows.map((r) => {
            const row = r as { alert_type: string; decision: string; suppress_reason: string | null }
            return [row.alert_type, row]
          }),
        )
        assert(byType.get('spo2_drop')?.suppress_reason === 'silent', '静默行 suppress_reason 应为 silent')
        assert(
          byType.get('param_request')?.suppress_reason === 'not_penetrable',
          'AR-21 行 suppress_reason 应为 not_penetrable',
        )
        const paramReplay = await dispatchReminder(db, {
          userId: 'u-re03-pg',
          level: 'LA-4',
          type: 'param_request',
          reason: 'PARAM_REQUEST',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 3, 0),
          quality: 'A',
        })
        assert(
          paramReplay.decision.suppressReason === 'not_penetrable',
          `重放应回 not_penetrable，实际 ${paramReplay.decision.suppressReason}`,
        )
        const counts = await loadReminderCounts(db, {
          userId: req.userId,
          type: req.type,
          at: req.at,
        })
        assert(counts.deliveredToday === 0, `夜间只落库不应占日预算，实际 ${counts.deliveredToday}`)
        return `AR-09/LA-3 silent、AR-21 not_penetrable（落库+重放）、日预算 0`
      })

      // 说明（P2-5）：两条连接在同一进程内交替发起，验证的是「串行语义 + 唯一约束兜底」，
      // 不等价于多进程/多实例的真并行压测；生产并发以 reminder_quota_slot_unique 决定胜负。
      await run('RE-03 并发：双连接交替不同 type（LA-2 ≤2、LA-4 ≤1，串行语义）', async () => {
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const at = new Date(2026, 2, 12, 10, 0)
          const nonSafety = await Promise.all(
            Array.from({ length: 5 }, (_, i) =>
              dispatchReminder(i % 2 === 0 ? db : another.db, {
                userId: 'u-re03-conc-diff',
                level: 'LA-2',
                type: `conc-${i}`,
                nightDate: '2026-03-11',
                at,
                quality: 'A',
              }),
            ),
          )
          const delivered = nonSafety.filter((r) => r.decision.deliver).length
          assert(delivered === 2, `LA-2 并发应只发 2 条，实际 ${delivered}`)

          const urgent = await Promise.all(
            Array.from({ length: 5 }, (_, i) =>
              dispatchReminder(i % 2 === 0 ? db : another.db, {
                userId: 'u-re03-conc-diff',
                level: 'LA-4',
                type: `urgent-${i}`,
                nightDate: '2026-03-11',
                at,
                quality: 'A',
              }),
            ),
          )
          const urgentDelivered = urgent.filter((r) => r.decision.deliver).length
          assert(urgentDelivered === 1, `LA-4 并发应只发 1 条，实际 ${urgentDelivered}`)

          const rows = await db.execute(
            sql`select decision, count(*)::int as n from reminder_dispatch_records
                where user_id = 'u-re03-conc-diff' group by decision`,
          )
          const byDecision = Object.fromEntries(
            rows.rows.map((r) => [String((r as { decision: string }).decision), Number((r as { n: number }).n)]),
          )
          assert(byDecision.delivered === 3, `落库 delivered 应为 3，实际 ${JSON.stringify(byDecision)}`)
          return `LA-2 发 ${delivered}/5、LA-4 发 ${urgentDelivered}/5；落库 ${JSON.stringify(byDecision)}（两连接交替，串行语义）`
        } finally {
          await another.client.close()
        }
      })

      await run('RE-03 并发：10 并发同键只落 1 行（双连接）', async () => {
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const at = new Date(2026, 2, 12, 10, 0)
          const tasks = Array.from({ length: 10 }, (_, i) =>
            dispatchReminder(i % 2 === 0 ? db : another.db, {
              userId: 'u-re03-conc',
              level: 'LA-2',
              type: 'leak_nights',
              nightDate: '2026-03-11',
              at,
              quality: 'A',
            }),
          )
          const results = await Promise.all(tasks)
          assert(results.length === 10, `并发成功数应为 10，实际 ${results.length}`)
          assert(
            results.filter((r) => r.record.action === 'inserted').length === 1,
            `应只有 1 次真正落库，实际 ${results.filter((r) => r.record.action === 'inserted').length}`,
          )
          const rows = await db.execute(
            sql`select count(*)::int as n from reminder_dispatch_records where user_id = 'u-re03-conc'`,
          )
          const n = Number((rows.rows[0] as { n: number }).n)
          assert(n === 1, `并发后记录行数应为 1，实际 ${n}`)
          const slots = await db.execute(
            sql`select count(*)::int as n from reminder_quota_slots where user_id = 'u-re03-conc'`,
          )
          const slotCount = Number((slots.rows[0] as { n: number }).n)
          assert(slotCount === 1, `同键并发后槽位应为 1，实际 ${slotCount}`)
          return '10 并发（两条连接）全部成功；表 1 行、槽位 1 个'
        } finally {
          await another.client.close()
        }
      })

      await run('BE-08 自定义免打扰与跨设备同键（真实驱动）', async () => {
        const userId = 'u-be08-pg'
        const rules = {
          config: { reminder: { quietStart: '01:00', quietEnd: '05:00', frequency: 'normal' } },
        }
        await db.execute(
          sql`insert into profile ("user_id","reminder_rules") values (${userId}, ${JSON.stringify(rules)}::jsonb)
              on conflict ("user_id") do update set "reminder_rules" = excluded."reminder_rules"`,
        )

        // 自定义 01:00–05:00 是夜间子集：02:00 只落库；05:00 仍在固定夜间，不能触达
        const quiet = await dispatchNotification(db, {
          userId,
          level: 'LA-2',
          type: 'be08-quiet',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 2, 0),
          quality: 'A',
          deviceId: 'dev-a',
        })
        assert(
          quiet.dispatch.decision.suppressReason === 'silent',
          `自定义窗口内应 silent，实际 ${quiet.dispatch.decision.suppressReason}`,
        )
        assert(quiet.quota.quiet.source === 'profile', '免打扰窗口来源应为 profile')
        assert(quiet.quota.quiet.night.start === '23:30', '应回显固定夜间底线 23:30')
        assert(quiet.dispatch.record.decision === 'recorded', '夜间应只落库')

        const beforeNightEnd = await dispatchNotification(db, {
          userId,
          level: 'LA-2',
          type: 'be08-night-floor',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 5, 0),
          quality: 'A',
        })
        assert(
          beforeNightEnd.dispatch.decision.deliver === false,
          '05:00 已过自定义窗口但仍在夜间底线内，不应触达',
        )

        // 关闭自定义（07:00–07:00）也不能解除夜间静默
        await db.execute(
          sql`update profile set "reminder_rules" = ${JSON.stringify({
            config: { reminder: { quietStart: '07:00', quietEnd: '07:00', frequency: 'normal' } },
          })}::jsonb where "user_id" = ${userId}`,
        )
        const closed = await dispatchNotification(db, {
          userId,
          level: 'LA-3',
          type: 'be08-closed-night',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 2, 30),
          quality: 'A',
        })
        assert(closed.dispatch.decision.deliver === false, '关闭自定义后夜间 LA-3 仍不应触达')
        assert(closed.dispatch.decision.suppressReason === 'silent', '关闭自定义后应为 silent')

        // 07:00 起恢复触达
        const resumed = await dispatchNotification(db, {
          userId,
          level: 'LA-2',
          type: 'be08-day',
          nightDate: '2026-03-11',
          at: new Date(2026, 2, 12, 7, 0),
          quality: 'A',
        })
        assert(resumed.dispatch.decision.deliver === true, '07:00 起应恢复触达')
        assert(resumed.quota.quiet.active === false, '07:00 后不应仍处于静默')
        assert(resumed.quota.remaining === 1, `余量应为 1，实际 ${resumed.quota.remaining}`)

        // 两台设备并发同键：只落 1 行、只占 1 个槽位
        const another = await createDb({ driver: 'postgres', url: URL, migrateOnCreate: false })
        try {
          const req = {
            userId,
            level: 'LA-2' as const,
            type: 'be08-conc',
            nightDate: '2026-03-11',
            at: new Date(2026, 2, 12, 9, 0),
            quality: 'A' as const,
          }
          const results = await Promise.all(
            Array.from({ length: 6 }, (_, i) =>
              dispatchNotification(i % 2 === 0 ? db : another.db, {
                ...req,
                deviceId: i % 2 === 0 ? 'dev-a' : 'dev-b',
              }),
            ),
          )
          assert(
            results.filter((r) => r.dispatch.record.action === 'inserted').length === 1,
            '跨设备并发同键应只落 1 行',
          )
          const row = await db.execute(
            sql`select count(*)::int as n from reminder_dispatch_records
                where user_id = ${userId} and alert_type = 'be08-conc'`,
          )
          assert(Number((row.rows[0] as { n: number }).n) === 1, '跨设备并发后应只有 1 行')
          const slots = await db.execute(
            sql`select count(*)::int as n from reminder_quota_slots
                where user_id = ${userId} and local_date = '2026-03-12'`,
          )
          assert(Number((slots.rows[0] as { n: number }).n) === 2, '当日应只有 2 个非安全类槽位')
        } finally {
          await another.client.close()
        }
        return '自定义 01:00–05:00 的 02:00/05:00 与关闭自定义的 02:30 均 silent；07:00 恢复；两台设备 6 并发同键只落 1 行'
      })

      await run('BE-07 生活方式服务：计划 ≤3、locked 带入、打卡、提示配额与归因（真实驱动）', async () => {
        const userId = 'u-be07-pg'
        const weekStart = '2026-03-09'
        const at = new Date(2026, 2, 11, 10, 0)
        await selectLifestyleFactors(db, {
          userId,
          factors: [
            { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
            { factor: 'weight', signal: 'present', evidenceNights: 7, actionable: true, rank: 2 },
          ],
        })
        const generated = await generateLifestylePlan(db, {
          userId,
          at,
          weekStart,
          primaryFactor: 'position',
          observationFactors: ['weight'],
          abilityLevel: 1,
        })
        assert(generated.plan.taskCount <= 3, `计划微任务应 ≤3，实际 ${generated.plan.taskCount}`)

        const lockedTask = generated.tasks.find((task) => task.factor === 'position')!
        await setTaskStatusService(db, {
          userId,
          taskId: lockedTask.id,
          status: 'active',
          locked: true,
        })
        const adjusted = await adjustLifestylePlan(db, {
          userId,
          weekStart,
          primaryFactor: 'weight',
          observationFactors: [],
          abilityLevel: 1,
          tasks: [
            {
              taskKey: 'weight-l1',
              factor: 'weight',
              actionText: '记下今天的晚餐时间',
              abilityLevel: 1,
              timeAnchor: 'after_dinner',
            },
          ],
          adjustmentReason: '改为体重主攻，保留锁定的体位任务',
        })
        assert(adjusted.plan.revision === 2, `改版 revision 应为 2，实际 ${adjusted.plan.revision}`)
        const carried = adjusted.currentTasks.find((task) => task.taskKey === 'position-l1')
        assert(carried?.locked === true, 'locked 任务应显式带入新 revision')

        const checkin = await checkinLifestyleTask(db, {
          userId,
          taskId: carried!.id,
          at: new Date(2026, 2, 11, 22, 0),
          checkinDate: '2026-03-11',
          status: 'done',
        })
        assert(checkin.action === 'inserted', '首次打卡应 inserted')
        assert(checkin.feedbackSentences <= 2, '打卡反馈应 ≤2 句')

        const tip = await dispatchLifestyleTip(db, {
          userId,
          at: new Date(2026, 2, 12, 22, 0),
          taskId: carried!.id,
        })
        assert(tip.delivered === true, `首次提示应触达，实际 ${tip.suppressReason}`)
        assert(tip.quota?.counts.deliveredToday === 1, '提示应计入全局日预算')
        const second = await dispatchLifestyleTip(db, {
          userId,
          at: new Date(2026, 2, 12, 22, 30),
          taskId: carried!.id,
        })
        assert(second.suppressReason === 'lifestyle_daily_cap', '同日第二次提示应被每日上限拦截')

        const attribution = await saveLifestyleAttributionView(db, {
          userId,
          factor: 'position',
          periodStart: '2026-03-09',
          periodEnd: '2026-03-15',
          weekStart,
          computeExecutionFromCheckins: true,
        })
        assert(attribution.attribution.notCausal === true, '归因 not_causal 必须固定 true')
        assert(attribution.attribution.sampleNights === null, '样本缺失应写 null')
        assert(
          attribution.attribution.causalLabel === '样本不足，只展示趋势，不构成因果结论。',
          `样本缺失时 causalLabel 应回到 insufficient_sample，实际 ${attribution.attribution.causalLabel}`,
        )

        // 恢复指定版本：产生新 revision，任务仍 ≤3
        const restored = await restorePlanService(db, { userId, weekStart, targetRevision: 1 })
        assert(restored.plan.revision === 3, `恢复后 revision 应为 3，实际 ${restored.plan.revision}`)
        assert(restored.currentTasks.length <= 3, '恢复后微任务应 ≤3')

        // 体重序列：同日同来源幂等
        const weightFirst = await recordWeight(db, {
          userId,
          measuredDate: '2026-03-10',
          weightKg: 72.4,
          source: 'manual',
        })
        const weightAgain = await recordWeight(db, {
          userId,
          measuredDate: '2026-03-10',
          weightKg: 72.4,
          source: 'manual',
        })
        assert(
          weightFirst.action === 'inserted' && weightAgain.action === 'unchanged',
          `体重同日同来源应幂等，实际 ${weightFirst.action}/${weightAgain.action}`,
        )
        const series = await listWeightSeries(db, {
          userId,
          from: '2026-03-01',
          to: '2026-03-31',
        })
        assert(series.length === 1 && series[0]!.weightKg === 72.4, '体重序列读取异常')

        // 断签「这次先不做」：服务端留痕
        const ack = await acknowledgeLifestyleEngagement(db, {
          userId,
          kind: 'interruption_skip',
          at: new Date(2026, 2, 20, 10, 0),
        })
        assert(ack.action === 'inserted', '断签确认应写入')

        return '计划 2 个微任务、locked 跨 revision 带入、恢复版本、三态打卡、提示每日 ≤1 且计入全局、体重幂等、断签确认留痕、归因 not_causal=true'
      })

      await run('BE-07/DATA-03 回滚演练：down 0013 → 0012 → 0011 → up 0011 → 0012 → 0013', async () => {
        const downAck = await runSqlFile(db, 'drizzle/rollback/0013_lifestyle_engagement_ack.down.sql')
        const afterAckDown = await publicTables(db)
        assert(
          !afterAckDown.includes('lifestyle_engagement_acks'),
          '0013 down 后仍存在 lifestyle_engagement_acks',
        )
        const downWeight = await runSqlFile(db, 'drizzle/rollback/0012_lifestyle_weight.down.sql')
        assert(
          !(await publicTables(db)).includes('lifestyle_weight_records'),
          '0012 down 后仍存在 lifestyle_weight_records',
        )
        const down = await runSqlFile(db, 'drizzle/rollback/0011_lifestyle_domain.down.sql')
        const afterDown = await publicTables(db)
        for (const table of [
          'lifestyle_factors',
          'lifestyle_plans',
          'lifestyle_tasks',
          'lifestyle_checkins',
          'lifestyle_attributions',
          'lifestyle_weight_records',
          'lifestyle_engagement_acks',
        ]) {
          assert(!afterDown.includes(table), `down 后仍存在 ${table}`)
        }
        assert(afterDown.includes('chronic_tags'), 'down 不应影响既有慢病表')
        const up = await runSqlFile(db, 'drizzle/0011_lifestyle_domain.sql')
        const upWeight = await runSqlFile(db, 'drizzle/0012_lifestyle_weight.sql')
        const upAck = await runSqlFile(db, 'drizzle/0013_lifestyle_engagement_ack.sql')
        const afterUp = await publicTables(db)
        for (const table of [
          'lifestyle_factors',
          'lifestyle_plans',
          'lifestyle_tasks',
          'lifestyle_checkins',
          'lifestyle_attributions',
          'lifestyle_weight_records',
          'lifestyle_engagement_acks',
        ]) {
          assert(afterUp.includes(table), `up 重放后缺少 ${table}`)
        }
        const cols = await db.execute(
          sql`select column_name from information_schema.columns
              where table_name = 'lifestyle_plans' and column_name = 'revision_history'`,
        )
        assert(cols.rows.length === 1, 'up 重放后缺少 revision_history 列')
        return `down ${downAck + downWeight + down} 条 → up ${up + upWeight + upAck} 条，表数 ${afterDown.length} → ${afterUp.length}`
      })

      await run('RE-03 回滚演练：down 0010 → 0009 → 0008 → up 0008 → 0009 → 0010', async () => {
        const downReason = await runSqlFile(db, 'drizzle/rollback/0010_reminder_suppress_reason.down.sql')
        const downSlots = await runSqlFile(db, 'drizzle/rollback/0009_reminder_quota_slots.down.sql')
        assert(
          !(await publicTables(db)).includes('reminder_quota_slots'),
          '0009 down 后仍存在 reminder_quota_slots',
        )
        const downDispatch = await runSqlFile(db, 'drizzle/rollback/0008_reminder_dispatch.down.sql')
        const afterDown = await publicTables(db)
        assert(!afterDown.includes('reminder_dispatch_records'), 'down 后仍存在 reminder_dispatch_records')
        assert(afterDown.includes('chronic_tags'), 'down 不应影响既有慢病表')

        const upDispatch = await runSqlFile(db, 'drizzle/0008_reminder_dispatch.sql')
        const upSlots = await runSqlFile(db, 'drizzle/0009_reminder_quota_slots.sql')
        const upReason = await runSqlFile(db, 'drizzle/0010_reminder_suppress_reason.sql')
        const afterUp = await publicTables(db)
        for (const table of ['reminder_dispatch_records', 'reminder_quota_slots']) {
          assert(afterUp.includes(table), `up 重放后缺少 ${table}`)
        }
        const cols = await db.execute(
          sql`select column_name from information_schema.columns
              where table_name = 'reminder_dispatch_records'`,
        )
        assert(
          cols.rows.some((r) => String((r as { column_name: string }).column_name) === 'suppress_reason'),
          'up 重放后缺少 suppress_reason 列',
        )
        return `down ${downReason + downSlots + downDispatch} 条 → up ${upDispatch + upSlots + upReason} 条，表数 ${afterDown.length} → ${afterUp.length}`
      })

      await run('DATA-01 回滚演练：down 删三表 → up 重放恢复', async () => {
        const down = await runSqlFile(db, 'drizzle/rollback/0007_chronic_domain.down.sql')
        const afterDown = await publicTables(db)
        for (const table of ['chronic_tags', 'follow_up_plans', 'follow_up_records']) {
          assert(!afterDown.includes(table), `down 后仍存在 ${table}`)
        }
        assert(afterDown.includes('telemetry_segments'), 'down 不应影响既有表')
        const up = await runSqlFile(db, 'drizzle/0007_chronic_domain.sql')
        const afterUp = await publicTables(db)
        for (const table of ['chronic_tags', 'follow_up_plans', 'follow_up_records']) {
          assert(afterUp.includes(table), `up 重放后缺少 ${table}`)
        }
        return `down ${down} 条 → up ${up} 条，表数 ${afterDown.length} → ${afterUp.length}`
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
