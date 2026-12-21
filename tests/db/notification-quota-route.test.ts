/**
 * BE-08 · 通知配额与免打扰接口（M2-3；FR-MON-08/09、FR-PREP-08；AC-19）。
 *
 * 走真实路由 + 真实 PGlite（`getSeededRuntimeDb()`），锁定：
 * - GET 返回配额余量、有效静默窗口（夜间 ∪ 自定义）与恢复时刻；
 * - 关闭自定义（起止相同）后 02:00 的 LA-2/LA-3 仍只落库；日间自定义关闭后立即触达；
 * - POST 超限降级为 budget，配额余量为 0；并发同键只落 1 行；
 * - 无真实推送通道：push 恒为 not_configured、actuallyPushed=false，文案不声称已推送；
 * - 缺失一律 null；非法入参 400；不做跨用户比较。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { profile, reminderDispatchRecords, reminderQuotaSlots } from '@/lib/db/schema'
import { SEED_USER_ID } from '@/lib/db/seed'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be08-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

interface QuietBody {
  start: string
  end: string
  source: 'profile' | 'default'
  enabled: boolean
  night: { start: string; end: string }
  active: boolean | null
  nextResumeAt: string | null
  label: string
}

interface QuotaBody {
  userId: string
  deviceId: string | null
  device: { id: string | null; persisted: boolean }
  policy: { intensity: string; source: string; dailyCap: number; quietEnabled: boolean; quietSource: string }
  quiet: QuietBody
  counts: { deliveredToday: number | null; urgentToday: number | null; sameTypeToday: number | null }
  remaining: number | null
  urgentRemaining: number | null
  localDate: string | null
  window: string | null
  push: { available: boolean; transport: string; note: string }
  consistency: { scope: string; note: string }
  ruleVersion: string
}

interface DispatchBody {
  deliver: boolean
  recordOnly: boolean
  suppressReason: string | null
  channels: string[]
  window: string | null
  localDate: string | null
  dedupeKey: string | null
  quiet: QuietBody
  counts: { deliveredToday: number | null; urgentToday: number | null; sameTypeToday: number | null }
  remaining: number | null
  urgentRemaining: number | null
  penetration: { penetrate: boolean; suppressedReason: string | null } | null
  record: { action: string; recorded: boolean; duplicate: boolean; id: number | null; decision: string | null }
  delivery: { inApp: boolean; push: string; actuallyPushed: boolean }
  push: { available: boolean; transport: string }
  device: { id: string | null; persisted: boolean }
  copy: string
  ruleVersion: string
}

let GET: (req: Request) => Promise<Response>
let POST: (req: Request) => Promise<Response>

beforeAll(async () => {
  const route = await import('@/app/api/reminders/quota/route')
  GET = route.GET as (req: Request) => Promise<Response>
  POST = route.POST as (req: Request) => Promise<Response>
})

afterAll(async () => {
  const { db } = await getRuntimeDb()
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  await db.delete(profile)
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

beforeEach(async () => {
  const { db } = await getRuntimeDb()
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  await db.delete(profile)
})

/** 用本地时间构造 ISO，避免运行环境时区影响窗口判定 */
function iso(h: number, m = 0, day = 12): string {
  return new Date(2026, 2, day, h, m, 0, 0).toISOString()
}

async function setProfile(quietStart: string, quietEnd: string, frequency = 'normal'): Promise<void> {
  const { db } = await getRuntimeDb()
  await db.delete(profile).where(eq(profile.userId, SEED_USER_ID))
  await db.insert(profile).values({
    userId: SEED_USER_ID,
    reminderRules: {
      config: {
        sleep: { start: '23:30', end: '07:00' },
        goal: { type: 'recommended' },
        reminder: { quietStart, quietEnd, frequency },
        style: 'brief',
        history: [],
      },
    },
  })
}

async function get(query: string): Promise<{ status: number; body: QuotaBody }> {
  const res = await GET(new Request(`http://localhost/api/reminders/quota?${query}`))
  return { status: res.status, body: (await res.json()) as QuotaBody }
}

async function post(body: Record<string, unknown>): Promise<{ status: number; body: DispatchBody }> {
  const res = await POST(
    new Request('http://localhost/api/reminders/quota', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as DispatchBody }
}

async function rowCount(): Promise<number> {
  const { db } = await getRuntimeDb()
  const rows = await db.select({ id: reminderDispatchRecords.id }).from(reminderDispatchRecords)
  return rows.length
}

describe('BE-08 GET · 免打扰与配额', () => {
  it('无档案：缺省 23:30–07:00、来源 default；02:00 静默且给出恢复时刻', async () => {
    const { status, body } = await get(`at=${encodeURIComponent(iso(2))}`)
    expect(status).toBe(200)
    expect(body.quiet).toMatchObject({
      start: '23:30',
      end: '07:00',
      source: 'default',
      enabled: true,
      active: true,
    })
    expect(body.quiet.nextResumeAt).toBe(new Date(2026, 2, 12, 7, 0, 0, 0).toISOString())
    expect(body.quiet.label).toContain('23:30–07:00')
    expect(body.window).toBe('quiet')
    expect(body.remaining).toBe(2)
    expect(body.urgentRemaining).toBe(1)
    expect(body.push).toMatchObject({ available: false, transport: 'not_configured' })
    expect(body.consistency.scope).toBe('server_db')
    expect(body.deviceId).toBeNull()
    expect(body.device).toEqual({ id: null, persisted: false })
    expect(body.ruleVersion).toBe('v3')
  })

  it('自定义 01:00–05:00：来源 profile；02:00 静默、08:00 已恢复；夜间底线到 07:00', async () => {
    await setProfile('01:00', '05:00')

    const night = await get(`at=${encodeURIComponent(iso(2))}&deviceId=dev-a`)
    expect(night.body.quiet).toMatchObject({
      start: '01:00',
      end: '05:00',
      source: 'profile',
      active: true,
      night: { start: '23:30', end: '07:00' },
    })
    expect(night.body.quiet.nextResumeAt).toBe(new Date(2026, 2, 12, 7, 0, 0, 0).toISOString())
    expect(night.body.deviceId).toBe('dev-a')
    expect(night.body.device).toEqual({ id: 'dev-a', persisted: false })

    // 06:00 已过自定义窗口，但仍在固定夜间区间：仍然静默
    const beforeNightEnd = await get(`at=${encodeURIComponent(iso(6))}`)
    expect(beforeNightEnd.body.quiet.active).toBe(true)
    expect(beforeNightEnd.body.window).toBe('quiet')

    const morning = await get(`at=${encodeURIComponent(iso(8))}`)
    expect(morning.body.quiet.active).toBe(false)
    expect(morning.body.quiet.nextResumeAt).toBeNull()
    expect(morning.body.window).toBe('daytime')
  })

  it('关闭自定义（起止相同）：enabled=false，但 02:00 仍静默到 07:00', async () => {
    await setProfile('07:00', '07:00')
    const { body } = await get(`at=${encodeURIComponent(iso(2))}`)
    expect(body.quiet).toMatchObject({ enabled: false, active: true, source: 'profile' })
    expect(body.quiet.nextResumeAt).toBe(new Date(2026, 2, 12, 7, 0, 0, 0).toISOString())
    expect(body.window).toBe('quiet')
    expect(body.policy.quietEnabled).toBe(false)
    expect(body.quiet.label).toContain('安全底线')
    expect(body.quiet.label).toContain('23:30–07:00')

    const day = await get(`at=${encodeURIComponent(iso(10))}`)
    expect(day.body.quiet.active).toBe(false)
    expect(day.body.window).toBe('daytime')
  })

  it('非法入参：强度 / 时间 400', async () => {
    expect((await get('intensity=ultra')).status).toBe(400)
    expect((await get('at=not-a-time')).status).toBe(400)
  })
})

describe('BE-08 POST · 免打扰与恢复', () => {
  it('缺省静默：02:00 LA-2 只落库、不触达、不占日预算，不声称已推送', async () => {
    const { status, body } = await post({
      level: 'LA-2',
      type: 'leak_nights',
      nightDate: '2026-03-11',
      at: iso(2),
    })
    expect(status).toBe(200)
    expect(body.deliver).toBe(false)
    expect(body.recordOnly).toBe(true)
    expect(body.suppressReason).toBe('silent')
    expect(body.channels).toEqual([])
    expect(body.window).toBe('quiet')
    expect(body.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
    expect(body.counts.deliveredToday).toBe(0)
    expect(body.remaining).toBe(2)
    expect(body.delivery).toEqual({ inApp: false, push: 'not_configured', actuallyPushed: false })
    expect(body.copy).not.toContain('已推送')
  })

  it('关闭自定义后：02:00 的 LA-2/LA-3 仍只落库；日间 13:30 的自定义时段关闭后立即触达', async () => {
    await setProfile('07:00', '07:00')
    for (const level of ['LA-2', 'LA-3'] as const) {
      const night = await post({
        level,
        type: `closed-${level}`,
        nightDate: '2026-03-11',
        at: iso(2),
      })
      expect(night.body.deliver).toBe(false)
      expect(night.body.suppressReason).toBe('silent')
      expect(night.body.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
      expect(night.body.quiet).toMatchObject({ enabled: false, active: true })
    }

    const dayReq = { level: 'LA-2', type: 'recover-day', nightDate: '2026-03-11', at: iso(13, 30) }
    await setProfile('13:00', '14:00')
    const quiet = await post(dayReq)
    expect(quiet.body.suppressReason).toBe('silent')
    expect(quiet.body.window).toBe('quiet')

    await setProfile('07:00', '07:00')
    const resumed = await post(dayReq)
    expect(resumed.body.deliver).toBe(true)
    expect(resumed.body.window).toBe('daytime')
    expect(resumed.body.quiet).toMatchObject({ enabled: false, active: false })
    expect(resumed.body.record).toMatchObject({ action: 'inserted', decision: 'delivered' })
    expect(resumed.body.delivery).toEqual({ inApp: true, push: 'not_configured', actuallyPushed: false })
  })

  it('自定义 01:00–05:00 时 23:45 的 LA-3 仍不触达（夜间底线不被缩短）', async () => {
    await setProfile('01:00', '05:00')
    const { body } = await post({
      level: 'LA-3',
      type: 'night-floor',
      nightDate: '2026-03-11',
      at: iso(23, 45),
    })
    expect(body.deliver).toBe(false)
    expect(body.suppressReason).toBe('silent')
    expect(body.window).toBe('quiet')
    expect(body.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
  })

  it('budget 抑制（skipped）时 copy 不写「只记录」；不指向未交付设置页', async () => {
    const base = { level: 'LA-2', nightDate: '2026-03-11', at: iso(10) }
    await post({ ...base, type: 'c-1' })
    await post({ ...base, type: 'c-2' })
    const third = await post({ ...base, type: 'c-3' })
    expect(third.body.record.action).toBe('skipped')
    expect(third.body.copy).not.toContain('只记录')
    expect(third.body.copy).not.toContain('设置')
  })

  it('自定义窗口内 LA-4 仍受白名单：AR-21 不穿透，急性症状可穿透', async () => {
    await setProfile('22:00', '06:00')

    const param = await post({
      level: 'LA-4',
      type: 'param_request',
      reason: 'PARAM_REQUEST',
      nightDate: '2026-03-11',
      at: iso(22, 30),
    })
    expect(param.body.suppressReason).toBe('not_penetrable')
    expect(param.body.penetration).toMatchObject({ penetrate: false, suppressedReason: 'not_penetrable' })

    const acute = await post({
      level: 'LA-4',
      type: 'acute',
      reason: 'ACUTE_SYMPTOM',
      nightDate: '2026-03-11',
      at: iso(22, 45),
    })
    expect(acute.body.deliver).toBe(true)
    expect(acute.body.penetration).toMatchObject({ penetrate: true })
  })
})

describe('BE-08 POST · 超限降级与并发', () => {
  it('非安全类每日 ≤2：第 3 条 budget，remaining=0，不落库', async () => {
    const base = { level: 'LA-2', nightDate: '2026-03-11', at: iso(10) }
    expect((await post({ ...base, type: 'a' })).body.deliver).toBe(true)
    expect((await post({ ...base, type: 'b' })).body.deliver).toBe(true)
    const third = await post({ ...base, type: 'c' })
    expect(third.body.suppressReason).toBe('budget')
    expect(third.body.remaining).toBe(0)
    expect(third.body.record.action).toBe('skipped')
    expect(await rowCount()).toBe(2)
  })

  it('6 并发同键（两台设备交替）：只落 1 行，其余 duplicate', async () => {
    const req = { level: 'LA-2', type: 'same', nightDate: '2026-03-10', at: iso(9) }
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => post({ ...req, deviceId: i % 2 === 0 ? 'dev-a' : 'dev-b' })),
    )
    expect(results.every((r) => r.status === 200)).toBe(true)
    expect(results.filter((r) => r.body.record.action === 'inserted')).toHaveLength(1)
    expect(results.filter((r) => r.body.record.duplicate)).toHaveLength(5)
    expect(await rowCount()).toBe(1)
  })

  it('非法入参 400：级别 / 日期 / 缺字段', async () => {
    expect((await post({ level: 'LA-9', type: 'x', nightDate: '2026-03-11' })).status).toBe(400)
    expect((await post({ level: 'LA-2', type: 'x', nightDate: '2026/03/11' })).status).toBe(400)
    expect((await post({ level: 'LA-2', nightDate: '2026-03-11' })).status).toBe(400)
  })
})
