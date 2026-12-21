/**
 * 种子数据（T0-7）：30 晚，含全部异常类型。
 *
 * 质量分布预期：正常夜 A 级、漏气/断连/补传夜 A 级（结构正常）、
 * 脏夜 D 级、样本不足夜 C 级、机型不支持夜 B 级。
 */

import type { Db } from '@/lib/db/client'
import { sql } from 'drizzle-orm'
import { auditLogs, devices, telemetrySegments, users } from '@/lib/db/schema'
import { assessQuality } from '@/lib/rules/quality'
import { ingestSegments, sortSegments } from '@/lib/telemetry/ingest'
import { simulateNap, simulateNight, type NightKind } from '@/lib/telemetry/simulator'
import { UNSUPPORTED, serializeSpo2Samples, type TelemetrySegment } from '@/lib/telemetry/fields'

export const SEED_USER_ID = 'u-seed-1'
export const SEED_DEVICE_SN = 'SIM-001'
export const SEED_MODEL = 'SIM-100'

/** 本地日期（YYYY-MM-DD），避免 UTC 偏移把「昨夜」挪到前一天 */
function localDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** 最近 30 个治疗夜：以今天为锚，昨晚为最后一夜（与 APP_NOW / 演示日期一致） */
export function recentSeedDates(now = new Date()): string[] {
  const dates: string[] = []
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date(now)
    d.setHours(12, 0, 0, 0)
    d.setDate(d.getDate() - 1 - i)
    dates.push(localDate(d))
  }
  return dates
}

/** 种子中的低氧夜下标（0 起）：留给测试与演示定位，不改变最后一夜 */
export const SEED_HYPOXIA_INDEX = 26

/** 30 晚的配方分布：最后一夜保持 normal，避免「昨夜」落在脏夜 */
export const SEED_PLAN: Array<{ nightDate: string; kind: NightKind; spo2Profile?: 'normal' | 'low' }> = (() => {
  const kinds: NightKind[] = [
    'normal', 'normal', 'normal', 'leak', 'normal',
    'normal', 'disconnect', 'normal', 'normal', 'normal',
    'backfill', 'normal', 'normal', 'leak', 'normal',
    'normal', 'short', 'normal', 'normal', 'normal',
    'dirty', 'normal', 'leak', 'dirty', 'disconnect',
    'normal', 'normal', 'backfill', 'normal', 'normal',
  ]
  const dates = recentSeedDates()
  return kinds.map((kind, i) => ({
    nightDate: dates[i]!,
    kind,
    // DATA-02 低氧夜夹具：第 27 夜（下标 26）注入低氧原始样本，其余夜间保持正常画像
    ...(i === SEED_HYPOXIA_INDEX ? { spo2Profile: 'low' as const } : {}),
  }))
})()

/** 补觉基准日：取第 10 个治疗夜，resolveNight 归到次日 14:00 */
export const SEED_NAP_BASE_DATE = SEED_PLAN[9]!.nightDate
export const SEED_NAP_NIGHT_DATE = (() => {
  const d = new Date(`${SEED_NAP_BASE_DATE}T12:00:00`)
  d.setDate(d.getDate() + 1)
  return localDate(d)
})()

export interface SeedResult {
  nights: number
  segments: number
  qualityCounts: Record<string, number>
  kinds: Record<string, number>
}

function toRow(s: TelemetrySegment, quality: string, reasons: Array<{ code: string; detail: string }>) {
  return {
    deviceSn: s.deviceSn,
    model: s.model,
    firmware: s.firmware,
    nightDate: s.nightDate,
    segmentNo: s.segmentNo,
    startTs: s.startTs,
    endTs: s.endTs,
    usageMinutes: s.usageMinutes,
    eventIndex: s.eventIndex,
    leakMedian: s.leakMedian,
    leakP95: s.leakP95,
    pressureAvg: s.pressureAvg,
    pressureP95: s.pressureP95,
    mode: s.mode,
    alarmCodes: s.alarmCodes,
    spo2Avg: s.spo2Avg,
    spo2Min: s.spo2Min,
    spo2Samples: serializeSpo2Samples(s.spo2Samples),
    hrAvg: s.hrAvg,
    position:
      s.position === UNSUPPORTED || s.position === null || typeof s.position === 'string'
        ? s.position
        : { ...s.position },
    dataCompleteness: s.dataCompleteness,
    clockDriftSeconds: s.clockDriftSeconds,
    sourceChannel: s.sourceChannel,
    ingestedAt: s.ingestedAt,
    isNap: s.isNap ?? false,
    quality,
    qualityReasons: reasons,
  }
}

/** 种子写入幂等；`ensureSeeded` 之上再加跨路由单飞（见 runtime.getSeededRuntimeDb） */
export async function seedDatabase(db: Db): Promise<SeedResult> {
  // 种子写入幂等（M2-2 收口 P1）：空库并发首请时可能有多条连接同时走到这里，
  // 用户 / 设备用主键冲突忽略，段数据用 seg_idem 唯一索引冲突忽略；
  // 只忽略唯一键冲突，其它写入错误照常抛出，不吞异常。
  await db
    .insert(users)
    .values({
      id: SEED_USER_ID,
      cohort: 'PB-2',
      timezone: 'Asia/Shanghai',
      ageGroup: 'adult',
    })
    .onConflictDoNothing()

  await db
    .insert(devices)
    .values({
      id: 'd-seed-1',
      userId: SEED_USER_ID,
      deviceSn: SEED_DEVICE_SN,
      model: SEED_MODEL,
      firmware: '1.4.2',
      capabilities: { leak: true, spo2: true, position: true, pressure: true },
    })
    .onConflictDoNothing()

  const qualityCounts: Record<string, number> = {}
  const kinds: Record<string, number> = {}
  let totalSegments = 0

  for (const plan of SEED_PLAN) {
    const segs = simulateNight({
      kind: plan.kind,
      nightDate: plan.nightDate,
      deviceSn: SEED_DEVICE_SN,
      model: SEED_MODEL,
      seed: 1000 + Number(plan.nightDate.replaceAll('-', '')) % 1_000_000,
      ...(plan.spo2Profile ? { spo2Profile: plan.spo2Profile } : {}),
    })
    const { inserted } = ingestSegments([], segs)
    const sorted = sortSegments(inserted)
    const { quality, reasons } = assessQuality(sorted)

    await db
      .insert(telemetrySegments)
      .values(sorted.map((s) => toRow(s, quality, reasons.map((r) => ({ code: r.code, detail: r.detail })))))
      .onConflictDoNothing()

    qualityCounts[quality] = (qualityCounts[quality] ?? 0) + 1
    kinds[plan.kind] = (kinds[plan.kind] ?? 0) + 1
    totalSegments += sorted.length
  }

  // 一段白天补觉：单独记账，不并入当夜达标判定
  const nap = simulateNap(SEED_NAP_BASE_DATE, SEED_DEVICE_SN, 99)
  const napQuality = assessQuality([nap])
  await db
    .insert(telemetrySegments)
    .values(toRow(nap, napQuality.quality, napQuality.reasons.map((r) => ({ code: r.code, detail: r.detail }))))
    .onConflictDoNothing()
  totalSegments += 1

  return { nights: SEED_PLAN.length, segments: totalSegments, qualityCounts, kinds }
}

/**
 * 注销留痕标记：只记“已注销”这一事实，不含任何健康数据。
 * 同时阻止空库自动补种子把已注销的数据重新写回来（DP-03）。
 */
export const DELETION_TOMBSTONE_PROMPT = 'deletion-tombstone'

export async function deletionTombstoneExists(db: Db): Promise<boolean> {
  const rows = await db.execute(
    sql`select 1 as hit from audit_logs where prompt_version = ${DELETION_TOMBSTONE_PROMPT} limit 1`,
  )
  return rows.rows.length > 0
}

/** 写一条最小注销留痕：无消息、无规则、无免责声明、无数据时点 */
export async function writeDeletionTombstone(db: Db): Promise<void> {
  await db.insert(auditLogs).values({
    messageId: 0,
    tier: 'LB-1',
    hitRuleIds: [],
    disclaimerIds: [],
    kbIds: [],
    promptVersion: DELETION_TOMBSTONE_PROMPT,
    ruleVersion: 'deletion',
    dataAsOf: null,
  })
}

/**
 * 空库时写入种子（启动脚本 / DB_AUTO_SEED=1 / 路由首请用）。
 *
 * 以 telemetry_segments 是否有数据作为判据，重复启动不会重复写入；
 * 已有数据时一律跳过，避免把 staging 上的真实导入数据覆盖掉。
 * 已注销（存在注销留痕）时同样跳过，禁止把删除过的数据重新种回来。
 */
export interface EnsureSeededResult {
  seeded: boolean
  nights: number
  segments: number
}

/**
 * 全局种子单飞（M2-2 收口 P1）。
 *
 * 根因是「每条路由各起一份 count → insert」：空库并发首请时都看到 0 段，
 * 于是都去写种子，后写的一方撞 `users_pkey`（`Key (id)=(u-seed-1)`）而 500。
 * 这里按 Db 实例共享同一个 seed promise，所有路由复用同一份，不各起一份；
 * 以 WeakMap 按连接隔离，测试里的独立库互不串场；promise settle 后释放，
 * 后续请求重新判空（注销留痕 / 已有数据仍然跳过）。
 */
const seedInFlight = new WeakMap<Db, Promise<EnsureSeededResult>>()

export function ensureSeeded(db: Db): Promise<EnsureSeededResult> {
  const inflight = seedInFlight.get(db)
  if (inflight) return inflight

  const task = runEnsureSeeded(db)
  seedInFlight.set(db, task)
  const release = () => {
    if (seedInFlight.get(db) === task) seedInFlight.delete(db)
  }
  // 成功与失败都释放：失败后下一次请求可以重试，不缓存错误
  void task.then(release, release)
  return task
}

async function runEnsureSeeded(db: Db): Promise<EnsureSeededResult> {
  const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
  const segments = Number((rows.rows[0] as { n: number } | undefined)?.n ?? 0)
  if (segments > 0 || (await deletionTombstoneExists(db))) {
    return { seeded: false, nights: 0, segments }
  }
  const result = await seedDatabase(db)
  return { seeded: true, nights: result.nights, segments: result.segments }
}
