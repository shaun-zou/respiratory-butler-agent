/**
 * BE-02 · 晨间摘要接口的血氧联动落库与次日置顶（M2-1）。
 *
 * 走真实路由 + 真实 PGlite，锁定：
 * - 跨请求去重：同一治疗夜第二次请求返回 duplicate，不重复落库/埋点；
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

async function fetchMorning(night?: string, device?: string): Promise<MorningReportPayload> {
  const params = new URLSearchParams()
  if (night) params.set('night', night)
  if (device) params.set('device', device)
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
    expect(afterMorning).toHaveLength(2)
    expect(afterMorning.filter((r) => r.delivered)).toHaveLength(1)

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

    // 4) 日间重复请求：duplicate，不重复触达/埋点
    const morningAgain = await fetchMorning(HYPOXIA_DATE)
    expect(morningAgain.spo2Link?.status).toBe('duplicate')
    expect(morningAgain.spo2Link?.placement).toBeNull()
    expect(morningAgain.spo2Link?.record).toMatchObject({ duplicate: true, recorded: false })
    expect(await linkRows()).toHaveLength(2)
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(1)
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
