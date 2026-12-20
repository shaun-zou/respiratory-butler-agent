/**
 * BE-02 · 夜间对话的联动落库（P2-1，M2-1）。
 *
 * 走真实 /api/chat + /api/reports/morning 与真实 PGlite：
 * - 夜间对话命中低氧 → 落库 delivered=false（不只落库晨间），并发 mon_alert_suppressed(silent)；
 * - 不产生 mon_alert_delivered（夜间不穿透、不触达）；
 * - 次日摘要仍能 linked 并置顶（夜间只落库不阻挡）；
 * - 同夜再次对话 / 超过 24h：文本照常回答，但回填 record.duplicate=true、不重复触达。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { SEED_DEVICE_SN } from '@/lib/db/seed'
import { spo2LinkRecords, trackingEvents } from '@/lib/db/schema'
import { simulateNight } from '@/lib/telemetry/simulator'
import type { MorningReportPayload } from '@/lib/reports/morning'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be02-chat-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

function localYmd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const tomorrow = new Date()
tomorrow.setDate(tomorrow.getDate() + 1)
const HYPOXIA_DATE = localYmd(tomorrow)
const NIGHT_NOW = `${localYmd(new Date())}T02:00:00`
const MORNING_NOW = `${HYPOXIA_DATE}T10:00:00`

type ChatHandler = (req: Request) => Promise<Response>
type GetHandler = (req: Request) => Promise<Response>

let chatPost: ChatHandler
let morningGet: GetHandler

beforeAll(async () => {
  const chat = await import('@/app/api/chat/route')
  chatPost = chat.POST as ChatHandler
  const morning = await import('@/app/api/reports/morning/route')
  morningGet = morning.GET as GetHandler

  const { db } = await getRuntimeDb()
  await importTelemetrySegments(
    db,
    simulateNight({
      kind: 'normal',
      nightDate: HYPOXIA_DATE,
      deviceSn: SEED_DEVICE_SN,
      model: 'SIM-100',
      seed: 9090,
      spo2Profile: 'low',
    }),
  )
})

afterAll(async () => {
  delete process.env.APP_NOW
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

interface ChatPayload {
  scenario: string | null
  ruleIds: string[]
  text: string
  spo2Link: { status: string; minutes: number | null } | null
  spo2LinkRecord: { recorded: boolean; delivered: boolean; duplicate: boolean } | null
}

async function ask(text: string): Promise<ChatPayload> {
  const res = await chatPost(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text,
        sessionId: 's-chat-be02',
        userId: 'u-seed-1',
        cohort: 'PB-2',
      }),
    }),
  )
  expect(res.status).toBe(200)
  const raw = await res.text()
  const lines = raw
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { type: string; payload?: ChatPayload })
  const final = lines.find((l) => l.type === 'final')
  expect(final?.payload).toBeDefined()
  return final!.payload!
}

async function fetchMorning(night: string): Promise<MorningReportPayload> {
  const res = await morningGet(new Request(`http://localhost/api/reports/morning?night=${night}`))
  expect(res.status).toBe(200)
  return (await res.json()) as MorningReportPayload
}

async function rows() {
  const { db } = await getRuntimeDb()
  return db.select().from(spo2LinkRecords).where(eq(spo2LinkRecords.nightDate, HYPOXIA_DATE))
}

async function trackingRows(eventName: string) {
  const { db } = await getRuntimeDb()
  return db.select().from(trackingEvents).where(eq(trackingEvents.eventName, eventName))
}

describe('夜间对话只落库（P2-1）', () => {
  it('夜间低氧对话：delivered=false + mon_alert_suppressed(silent)，无 delivered 事件', async () => {
    process.env.APP_NOW = NIGHT_NOW
    const payload = await ask('昨晚血氧多少')

    expect(payload.spo2Link?.status).toBe('night_record_only')
    expect(payload.spo2Link?.minutes).toBe(14)
    expect(payload.spo2LinkRecord).toMatchObject({ recorded: true, delivered: false })
    // 夜间仍走既有 AA-3，不出 AR-09 日间话术
    expect(payload.ruleIds).not.toContain('AR-09')

    const linkRows = await rows()
    expect(linkRows).toHaveLength(1)
    expect(linkRows[0]).toMatchObject({
      deviceSn: SEED_DEVICE_SN,
      delivered: false,
      surface: 'night_record_only',
      dedupeKey: `${SEED_DEVICE_SN}|${HYPOXIA_DATE}|spo2_low`,
    })

    const suppressed = await trackingRows('mon_alert_suppressed')
    expect(suppressed).toHaveLength(1)
    expect(suppressed[0]?.props).toMatchObject({
      suppress_reason: 'silent',
      channel: 'in_app',
      surface: 'night_record_only',
      is_push: false,
    })
    expect(suppressed[0]?.common).toMatchObject({ user_id: 'u-seed-1', cohort: 'PB-2' })
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(0)
  })

  it('同夜再次打开摘要：linked + 置顶，同一行升级为已触达', async () => {
    process.env.APP_NOW = MORNING_NOW
    const body = await fetchMorning(HYPOXIA_DATE)
    expect(body.spo2Link?.status).toBe('linked')
    expect(body.spo2Link?.placement?.slot).toBe('morning_top')
    expect(body.spo2Link?.record).toMatchObject({ recorded: true, delivered: true })

    const linkRows = await rows()
    expect(linkRows).toHaveLength(1)
    expect(linkRows[0]).toMatchObject({ delivered: true, status: 'linked' })
    expect(await trackingRows('mon_alert_delivered')).toHaveLength(1)
  })

  it('同一治疗夜再次对话提问：文本照常回答，但回填 record.duplicate=true、不重复触达', async () => {
    process.env.APP_NOW = MORNING_NOW
    const before = (await trackingRows('mon_alert_delivered')).length
    const payload = await ask('昨晚血氧多少')

    expect(payload.text.length).toBeGreaterThan(0)
    expect(payload.spo2Link?.status).toBe('duplicate')
    expect(payload.spo2LinkRecord).toMatchObject({ duplicate: true, recorded: false, delivered: true })
    expect((await trackingRows('mon_alert_delivered')).length).toBe(before)
    expect(await rows()).toHaveLength(1)
  })

  it('超过 24h 再对话：规则仍 linked，落库 duplicate、事件不增', async () => {
    const later = new Date(new Date(MORNING_NOW).getTime() + 25 * 3600000)
    process.env.APP_NOW = `${localYmd(later)}T${String(later.getHours()).padStart(2, '0')}:${String(later.getMinutes()).padStart(2, '0')}:00`
    const before = (await trackingRows('mon_alert_delivered')).length
    const payload = await ask('昨晚血氧多少')

    expect(payload.spo2Link?.status).toBe('duplicate')
    expect(payload.spo2LinkRecord).toMatchObject({ duplicate: true, recorded: false, delivered: true })
    expect((await trackingRows('mon_alert_delivered')).length).toBe(before)
    expect(await rows()).toHaveLength(1)
  })
})
