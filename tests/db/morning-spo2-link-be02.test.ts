/**
 * BE-02 · 晨间摘要接口的血氧联动落库与次日置顶（M2-1）。
 *
 * 走真实路由 + 真实 PGlite，锁定：
 * - 跨请求去重：同一治疗夜第二次请求返回 duplicate，不重复落库/埋点；
 *   同一治疗夜永久只触达一次（>24h 规则层仍 linked，落库层 duplicate、卡片仍在）；
 * - 夜间只落库：静默窗口内 delivered=false，不触达、不写入已触达历史；
 * - 次日置顶：日间联动给出 placement（站内强标记，push=false），不新增推送；
 * - 真实 deviceSn：落库键与设备列都是 SIM-001 / SIM-002，不再是 local；
 * - 多设备隔离：同一夜的联动按设备各自成立。
 *
 * 不改 88 / 12 阈值、AR-09 夜间不穿透语义与 guard/ 判定。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { SEED_DEVICE_SN, SEED_HYPOXIA_INDEX, SEED_PLAN } from '@/lib/db/seed'
import { spo2LinkRecords, trackingEvents } from '@/lib/db/schema'
import { simulateNight } from '@/lib/telemetry/simulator'
import type { MorningReportPayload } from '@/lib/reports/morning'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be02-morning-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

const HYPOXIA_DATE = SEED_PLAN[SEED_HYPOXIA_INDEX]!.nightDate
const LATEST_DATE = SEED_PLAN.at(-1)!.nightDate

function localYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 用 APP_NOW 固定「现在」，夜间/日间判定不依赖测试运行时刻 */
const TODAY = localYmd()
const NIGHT_NOW = `${TODAY}T02:00:00`
const DAY_NOW = `${TODAY}T10:00:00`

type Handler = (req: Request) => Promise<Response>

let morningGet: Handler

beforeAll(async () => {
  const morning = await import('@/app/api/reports/morning/route')
  morningGet = morning.GET as Handler
})

afterAll(async () => {
  delete process.env.APP_NOW
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

async function fetchMorning(
  night?: string,
  device?: string,
  extra: Record<string, string> = {},
): Promise<MorningReportPayload> {
  const params = new URLSearchParams()
  if (night) params.set('night', night)
  if (device) params.set('device', device)
  for (const [k, v] of Object.entries(extra)) params.set(k, v)
  const qs = params.toString()
  const res = await morningGet(new Request(`http://localhost/api/reports/morning${qs ? `?${qs}` : ''}`))
  expect(res.status).toBe(200)
  return (await res.json()) as MorningReportPayload
}

async function linkRows() {
  const { db } = await getRuntimeDb()
  return db.select().from(spo2LinkRecords)
}

async function trackingRows(eventName: string) {
  const { db } = await getRuntimeDb()
  return db.select().from(trackingEvents).where(eq(trackingEvents.eventName, eventName))
}

describe('跨请求去重 · 夜间只落库 · 次日置顶', () => {
  it('夜间只落库不触达；重复请求 duplicate；日间置顶 1 次；再请求仍 duplicate', async () => {
    process.env.APP_NOW = NIGHT_NOW

    // 1) 夜间命中：只落库
    const night = await fetchMorning(HYPOXIA_DATE)
    expect(night.spo2Link?.status).toBe('night_record_only')
    expect(night.spo2Link?.deliver).toBe(false)
    expect(night.spo2Link?.minutes).toBe(14)
    expect(night.spo2Link?.placement).toBeNull()
    expect(night.spo2Link?.record).toMatchObject({ action: 'inserted', delivered: false, duplicate: false })

    const afterNight = await linkRows()
    expect(afterNight).toHaveLength(1)
    expect(afterNight[0]).toMatchObject({
      deviceSn: SEED_DEVICE_SN,
      nightDate: HYPOXIA_DATE,
      dedupeKey: `${SEED_DEVICE_SN}|${HYPOXIA_DATE}|spo2_low`,
      delivered: false,
      surface: 'night_record_only',
    })
    // 夜间不触达：只有静默埋点，没有 delivered 事件
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(0)
    expect(await trackingRows('mon_alert_suppressed')).toHaveLength(1)

    // 2) 夜间重复请求：duplicate，不重复落库/埋点
    const nightAgain = await fetchMorning(HYPOXIA_DATE)
    expect(nightAgain.spo2Link?.status).toBe('duplicate')
    expect(nightAgain.spo2Link?.deliver).toBe(false)
    expect(nightAgain.spo2Link?.placement).toBeNull()
    expect(nightAgain.spo2Link?.record).toMatchObject({ duplicate: true, recorded: false })
    expect(await linkRows()).toHaveLength(1)
    expect(await trackingRows('mon_alert_suppressed')).toHaveLength(1)

    // 3) 次日日间：置顶联动（夜间只落库不阻挡）
    process.env.APP_NOW = DAY_NOW
    const morning = await fetchMorning(HYPOXIA_DATE)
    expect(morning.spo2Link?.status).toBe('linked')
    expect(morning.spo2Link?.deliver).toBe(true)
    expect(morning.spo2Link?.surface).toBe('morning_digest')
    expect(morning.spo2Link?.placement).toEqual({
      slot: 'morning_top',
      order: 0,
      strongMark: true,
      channel: 'in_app',
      push: false,
    })
    expect(morning.spo2Link?.record).toMatchObject({ action: 'inserted', delivered: true })

    const afterMorning = await linkRows()
    // 唯一键：夜间只落库的那一行升级为已触达，表内仍只有 1 行
    expect(afterMorning).toHaveLength(1)
    expect(afterMorning[0]).toMatchObject({ delivered: true, status: 'linked', surface: 'morning_digest' })

    const delivered = await trackingRows('mon_alert_delivered')
    expect(delivered).toHaveLength(1)
    expect(delivered[0]?.props).toMatchObject({
      channel: 'in_app',
      surface: 'morning_digest',
      is_push: false,
      minutes: 14,
      dedupe_key: `${SEED_DEVICE_SN}|${HYPOXIA_DATE}|spo2_low`,
    })
    // 埋点里不出现推送渠道
    expect(JSON.stringify(delivered[0]?.props)).not.toContain('"push"')
    expect(await trackingRows('mon_event_fired')).toHaveLength(1)

    // 4) 日间重复请求：duplicate，不重复触达/埋点，但卡片仍在（P2-5 重复展示口径）
    const morningAgain = await fetchMorning(HYPOXIA_DATE)
    expect(morningAgain.spo2Link?.status).toBe('duplicate')
    expect(morningAgain.spo2Link?.deliver).toBe(false)
    expect(morningAgain.spo2Link?.placement).toEqual({
      slot: 'morning_top',
      order: 0,
      strongMark: true,
      channel: 'in_app',
      push: false,
    })
    expect(morningAgain.spo2Link?.record).toMatchObject({ duplicate: true, recorded: false, delivered: true })
    expect(await linkRows()).toHaveLength(1)
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(1)
    expect(await trackingRows('mon_event_fired')).toHaveLength(1)
  })

  it('超过 24h 再看同一治疗夜：规则仍 linked，落库 duplicate、不重复触达，卡片仍在', async () => {
    const later = new Date(new Date(`${TODAY}T10:00:00`).getTime() + 25 * 3600000)
    process.env.APP_NOW = `${localYmd(later)}T${String(later.getHours()).padStart(2, '0')}:${String(later.getMinutes()).padStart(2, '0')}:00`
    const before = await trackingRows('mon_alert_delivered')

    const body = await fetchMorning(HYPOXIA_DATE)
    // 规则层 24h 窗口已过（内部仍判 linked），落库层唯一键收口为 duplicate
    expect(body.spo2Link?.status).toBe('duplicate')
    expect(body.spo2Link?.deliver).toBe(false)
    expect(body.spo2Link?.placement?.slot).toBe('morning_top')
    expect(body.spo2Link?.record).toMatchObject({ duplicate: true, recorded: false, delivered: true })
    expect(await linkRows()).toHaveLength(1)
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(before.length)
  })

  it('未达阈值的正常夜不落库、不置顶、不出血氧结论', async () => {
    process.env.APP_NOW = DAY_NOW
    const body = await fetchMorning(LATEST_DATE)
    expect(body.nightDate).toBe(LATEST_DATE)
    expect(body.spo2Link?.status).toBe('below_threshold')
    expect(body.spo2Link?.placement).toBeNull()
    expect(body.spo2Link?.record).toMatchObject({ action: 'skipped', recorded: false })

    const rows = await linkRows()
    expect(rows.every((r) => r.nightDate !== LATEST_DATE)).toBe(true)
  })
})

describe('多设备家庭按设备隔离', () => {
  it('另一设备的同一治疗夜独立联动，不使用占位 local', async () => {
    const { db } = await getRuntimeDb()
    const otherDevice = 'SIM-002'
    const provider = simulateNight({
      kind: 'normal',
      nightDate: HYPOXIA_DATE,
      deviceSn: otherDevice,
      model: 'SIM-100',
      seed: 4242,
      spo2Profile: 'low',
    })
    await importTelemetrySegments(db, provider)

    process.env.APP_NOW = DAY_NOW
    const body = await fetchMorning(HYPOXIA_DATE, otherDevice)
    expect(body.nightDate).toBe(HYPOXIA_DATE)
    expect(body.spo2Link?.status).toBe('linked')
    expect(body.spo2Link?.dedupeKey).toBe(`${otherDevice}|${HYPOXIA_DATE}|spo2_low`)
    expect(body.spo2Link?.placement?.slot).toBe('morning_top')

    const rows = await db
      .select()
      .from(spo2LinkRecords)
      .where(eq(spo2LinkRecords.deviceSn, otherDevice))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.delivered).toBe(true)

    // 主设备已有的同日记录不受影响（键按设备隔离）
    const main = await db
      .select()
      .from(spo2LinkRecords)
      .where(eq(spo2LinkRecords.deviceSn, SEED_DEVICE_SN))
    expect(main.length).toBeGreaterThan(0)

    const keyCount = await db.execute(
      sql`select count(*)::int as n from spo2_link_records where dedupe_key like 'local|%'`,
    )
    expect(Number((keyCount.rows[0] as { n: number }).n)).toBe(0)
  })
})

describe('并发同键请求（P1 唯一索引兜底）', () => {
  it('Promise.all 同夜并发：表只 1 行，mon_alert_delivered 只 +1，两张卡片都可见', async () => {
    const { db } = await getRuntimeDb()
    await db.delete(spo2LinkRecords).where(eq(spo2LinkRecords.nightDate, HYPOXIA_DATE))
    // 用不同的判定时刻，避免与前面用例的埋点幂等键（含 ts_client）相撞
    process.env.APP_NOW = `${TODAY}T11:15:00`
    const beforeDelivered = (await trackingRows('mon_alert_delivered')).length

    const [a, b] = await Promise.all([fetchMorning(HYPOXIA_DATE), fetchMorning(HYPOXIA_DATE)])
    const statuses = [a.spo2Link?.status, b.spo2Link?.status].sort()
    // 一个请求真正触达，另一个落库层判 duplicate（不重复触达）
    expect(statuses).toEqual(['duplicate', 'linked'])
    expect([a.spo2Link?.record, b.spo2Link?.record].filter((r) => r?.recorded === true)).toHaveLength(1)
    // 重复展示口径：两个响应都带置顶卡片
    expect(a.spo2Link?.placement?.slot).toBe('morning_top')
    expect(b.spo2Link?.placement?.slot).toBe('morning_top')

    const rows = (await linkRows()).filter((r) => r.nightDate === HYPOXIA_DATE)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.delivered).toBe(true)
    expect((await trackingRows('mon_alert_delivered')).length).toBe(beforeDelivered + 1)
  })
})

describe('埋点身份维度（P2-5）', () => {
  it('按请求 user/cohort/session 记录，不把 PB-3 记成 PB-2', async () => {
    const { db } = await getRuntimeDb()
    await db.delete(spo2LinkRecords).where(eq(spo2LinkRecords.nightDate, HYPOXIA_DATE))
    await db.delete(trackingEvents).where(eq(trackingEvents.eventName, 'mon_alert_delivered'))
    process.env.APP_NOW = DAY_NOW

    const body = await fetchMorning(HYPOXIA_DATE, undefined, {
      user: 'u-seed-1',
      cohort: 'PB-3',
      session: 's-test',
    })
    expect(body.spo2Link?.status).toBe('linked')

    const rows = await trackingRows('mon_alert_delivered')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.common).toMatchObject({
      user_id: 'u-seed-1',
      cohort: 'PB-3',
      session_id: 's-test',
    })
  })

  it('未传参数时 cohort 取库内值、session 显式登记为 s-unspecified', async () => {
    const { db } = await getRuntimeDb()
    await db.delete(spo2LinkRecords).where(eq(spo2LinkRecords.nightDate, HYPOXIA_DATE))
    await db.delete(trackingEvents).where(eq(trackingEvents.eventName, 'mon_alert_delivered'))
    process.env.APP_NOW = DAY_NOW

    await fetchMorning(HYPOXIA_DATE)
    const rows = await trackingRows('mon_alert_delivered')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.common).toMatchObject({
      user_id: 'u-seed-1',
      cohort: 'PB-2',
      session_id: 's-unspecified',
    })
  })
})
