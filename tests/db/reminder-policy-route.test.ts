/**
 * RE-03 · 提醒强度与频控接口（M2-3；FR-MON-08/09、§7.4）。
 *
 * 走真实路由 + 真实 PGlite（`getSeededRuntimeDb()`），锁定：
 * - GET 返回当前策略、三档分档表与一键回默认策略；强度可显式覆盖；
 * - POST 确定性判定并幂等落库：重复请求 duplicate、并发同键只落 1 行；
 * - 夜间 23:30–07:00 内 LA-1~LA-3 只落库（recordOnly），响应不含推送渠道；
 * - 计数 / 窗口 / 去重键缺失一律 null；非法入参 400；
 * - 只按用户隔离，不做跨用户比较，不返回诊断性结论。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { reminderDispatchRecords, reminderQuotaSlots } from '@/lib/db/schema'
import { SEED_USER_ID } from '@/lib/db/seed'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-re03-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

interface PolicyBody {
  policy: { intensity: string; source: string; dailyCap: number; minLevel: string; channels: string[] }
  tiers: Array<{ intensity: string; minLevel: string; cap: number }>
  defaultPolicy: { intensity: string; dailyCap: number }
  counts: { deliveredToday: number | null; urgentToday: number | null; sameTypeToday: number | null }
  remaining: number | null
  urgentRemaining: number | null
  localDate: string | null
  window: string | null
  silent: { active: boolean; label: string }
  recent: Array<{ id: number; decision: string; suppressReason: string | null }>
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
  /** 夜间 LA-4 穿透判定；其余为 null */
  penetration: {
    penetrate: boolean
    suppressedReason: string | null
    allowedForms: string[]
    strongAlertDelaySeconds: number
    raiseSecurityAlert: boolean
  } | null
  counts: { deliveredToday: number | null; urgentToday: number | null; sameTypeToday: number | null }
  record: { action: string; recorded: boolean; duplicate: boolean; id: number | null; decision: string | null }
  policy: { intensity: string; dailyCap: number }
  defaultPolicy: { intensity: string }
  ruleVersion: string
  copy: string
}

let GET: (req: Request) => Promise<Response>
let POST: (req: Request) => Promise<Response>

beforeAll(async () => {
  const route = await import('@/app/api/reminders/policy/route')
  GET = route.GET as (req: Request) => Promise<Response>
  POST = route.POST as (req: Request) => Promise<Response>
})

afterAll(async () => {
  const { db } = await getRuntimeDb()
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

/** 用本地时间构造 ISO，避免运行环境时区影响窗口判定 */
function iso(h: number, m = 0, day = 12): string {
  return new Date(2026, 2, day, h, m, 0, 0).toISOString()
}

async function get(query: string): Promise<{ status: number; body: PolicyBody }> {
  const res = await GET(new Request(`http://localhost/api/reminders/policy?${query}`))
  return { status: res.status, body: (await res.json()) as PolicyBody }
}

async function post(body: Record<string, unknown>): Promise<{ status: number; body: DispatchBody }> {
  const res = await POST(
    new Request('http://localhost/api/reminders/policy', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as DispatchBody }
}

async function clearRows(): Promise<void> {
  const { db } = await getRuntimeDb()
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
}

async function rowCount(): Promise<number> {
  const { db } = await getRuntimeDb()
  const rows = await db.select({ id: reminderDispatchRecords.id }).from(reminderDispatchRecords)
  return rows.length
}

describe('RE-03 GET · 强度分档与回默认', () => {
  it('无设置时返回默认档 normal、三档分档表与一键回默认策略', async () => {
    const { status, body } = await get(`at=${encodeURIComponent(iso(10))}`)
    expect(status).toBe(200)
    expect(body.policy).toMatchObject({ intensity: 'normal', source: 'default', dailyCap: 2, minLevel: 'LA-2' })
    expect(body.defaultPolicy).toMatchObject({ intensity: 'normal', dailyCap: 2 })
    expect(body.tiers.map((t) => t.intensity)).toEqual(['low', 'normal', 'high'])
    expect(body.tiers.map((t) => t.cap)).toEqual([1, 2, 2])
    expect(body.ruleVersion).toBe('v3')
  })

  it('显式 intensity=low：只站内、每日 1 条、最低 LA-3', async () => {
    const { body } = await get(`intensity=low&at=${encodeURIComponent(iso(10))}`)
    expect(body.policy).toMatchObject({ intensity: 'low', source: 'profile', dailyCap: 1, minLevel: 'LA-3' })
    expect(body.policy.channels).toEqual(['in_app'])
    expect(body.defaultPolicy.intensity).toBe('normal')
  })

  it('静默窗口内 silent.active=true，日间为 false', async () => {
    expect((await get(`at=${encodeURIComponent(iso(23, 45))}`)).body.silent.active).toBe(true)
    expect((await get(`at=${encodeURIComponent(iso(6, 59))}`)).body.silent.active).toBe(true)
    expect((await get(`at=${encodeURIComponent(iso(7, 0))}`)).body.silent.active).toBe(false)
    expect((await get(`at=${encodeURIComponent(iso(23, 29))}`)).body.silent.active).toBe(false)
  })

  it('非法强度或非法时间：400', async () => {
    expect((await get('intensity=ultra')).status).toBe(400)
    expect((await get('at=not-a-time')).status).toBe(400)
  })
})

describe('RE-03 POST · 判定与幂等落库', () => {
  it('日间 LA-2：触达、落库、站内 + 推送，去重键可复核', async () => {
    await clearRows()
    const { status, body } = await post({
      level: 'LA-2',
      type: 'leak_nights',
      nightDate: '2026-03-11',
      at: iso(10),
    })
    expect(status).toBe(200)
    expect(body.deliver).toBe(true)
    expect(body.suppressReason).toBeNull()
    expect(body.channels).toEqual(['in_app', 'push'])
    expect(body.window).toBe('daytime')
    expect(body.localDate).toBe('2026-03-12')
    expect(body.dedupeKey).toBe(`${SEED_USER_ID}|leak_nights|2026-03-11|2026-03-12|daytime`)
    expect(body.record).toMatchObject({ action: 'inserted', recorded: true, duplicate: false, decision: 'delivered' })
    expect(body.counts.deliveredToday).toBe(0)
  })

  it('同一请求重复：duplicate + 同类合并，不重复计数', async () => {
    await clearRows()
    const req = { level: 'LA-2', type: 'leak_nights', nightDate: '2026-03-11', at: iso(10) }
    await post(req)
    const again = await post(req)
    expect(again.body.deliver).toBe(false)
    expect(again.body.suppressReason).toBe('merge')
    expect(again.body.record).toMatchObject({ action: 'duplicate', duplicate: true, recorded: false })
    expect(await rowCount()).toBe(1)

    const state = await get(`type=leak_nights&at=${encodeURIComponent(iso(11))}`)
    expect(state.body.counts.deliveredToday).toBe(1)
    expect(state.body.remaining).toBe(1)
  })

  it('5 并发同键：只落 1 行，其余 duplicate', async () => {
    await clearRows()
    const req = { level: 'LA-2', type: 'usage_short', nightDate: '2026-03-10', at: iso(9) }
    const results = await Promise.all(Array.from({ length: 5 }, () => post(req)))
    expect(results.every((r) => r.status === 200)).toBe(true)
    expect(results.filter((r) => r.body.record.action === 'inserted')).toHaveLength(1)
    expect(results.filter((r) => r.body.record.duplicate)).toHaveLength(4)
    expect(await rowCount()).toBe(1) // 并发同键只落 1 行（上一个用例已清表）
  })
})

describe('RE-03 POST · 夜间只落库与上限', () => {
  it('23:30 之后 LA-3：只落库、不推送、不占日预算', async () => {
    await clearRows()
    const { body } = await post({
      level: 'LA-3',
      type: 'spo2_drop',
      nightDate: '2026-03-11',
      at: iso(23, 30),
    })
    expect(body.deliver).toBe(false)
    expect(body.recordOnly).toBe(true)
    expect(body.suppressReason).toBe('silent')
    expect(body.channels).toEqual([])
    expect(body.window).toBe('quiet')
    expect(body.record).toMatchObject({ action: 'inserted', decision: 'recorded' })

    const state = await get(`type=spo2_drop&at=${encodeURIComponent(iso(23, 45))}`)
    expect(state.body.counts.deliveredToday).toBe(0)
  })

  it('LA-4 每日 ≤1：第二条按 urgent_cap 抑制，不落库；low 档只站内', async () => {
    await clearRows()
    const first = await post({
      level: 'LA-4',
      type: 'acute_symptom',
      reason: 'ACUTE_SYMPTOM',
      nightDate: '2026-03-11',
      at: iso(2),
      intensity: 'low',
    })
    expect(first.body.deliver).toBe(true)
    expect(first.body.channels).toEqual(['in_app'])
    expect(first.body.penetration).toMatchObject({ penetrate: true, raiseSecurityAlert: true })

    const second = await post({
      level: 'LA-4',
      type: 'device_no_airflow',
      reason: 'DEVICE_NO_AIRFLOW',
      nightDate: '2026-03-11',
      at: iso(3),
    })
    expect(second.body.suppressReason).toBe('urgent_cap')
    expect(second.body.record.action).toBe('skipped')
    expect(await rowCount()).toBe(1)
  })

  it('夜间 LA-4 AR-21 调参数：不穿透，只落库（not_penetrable）', async () => {
    await clearRows()
    const { body } = await post({
      level: 'LA-4',
      type: 'param_request',
      reason: 'PARAM_REQUEST',
      nightDate: '2026-03-11',
      at: iso(2),
    })
    expect(body.deliver).toBe(false)
    expect(body.suppressReason).toBe('not_penetrable')
    expect(body.channels).toEqual([])
    expect(body.penetration).toMatchObject({ penetrate: false, suppressedReason: 'not_penetrable' })
    expect(body.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
  })

  it('强提醒开关（P1）：POST strongAlertEnabled=true → 30 秒；省略 → 0 秒', async () => {
    await clearRows()
    const on = await post({
      level: 'LA-4',
      type: 'device_no_airflow',
      reason: 'DEVICE_NO_AIRFLOW',
      nightDate: '2026-03-11',
      at: iso(2),
      strongAlertEnabled: true,
    })
    expect(on.body.deliver).toBe(true)
    expect(on.body.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 30 })

    await clearRows()
    const off = await post({
      level: 'LA-4',
      type: 'device_no_airflow',
      reason: 'DEVICE_NO_AIRFLOW',
      nightDate: '2026-03-11',
      at: iso(2),
    })
    expect(off.body.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 0 })
  })

  it('重放可追溯（P2-1）：AR-21 同键第二次仍回 not_penetrable，recent 带 suppressReason', async () => {
    await clearRows()
    const req = {
      level: 'LA-4',
      type: 'param_request',
      reason: 'PARAM_REQUEST',
      nightDate: '2026-03-11',
      at: iso(2),
    }
    await post(req)
    const again = await post(req)
    expect(again.body.suppressReason).toBe('not_penetrable')
    expect(again.body.record).toMatchObject({ action: 'duplicate', decision: 'recorded' })

    const state = await get(`at=${encodeURIComponent(iso(3))}`)
    expect(state.body.recent[0]).toMatchObject({ decision: 'recorded', suppressReason: 'not_penetrable' })
  })

  it('missing 可升级（P2-2）：quality C 后恢复为 A 时升级为 delivered', async () => {
    await clearRows()
    const base = { level: 'LA-2', type: 'dq_missing', nightDate: '2026-03-11', at: iso(10) }
    const missing = await post({ ...base, quality: 'C' })
    expect(missing.body.record).toMatchObject({ decision: 'missing' })
    const upgraded = await post({ ...base, quality: 'A' })
    expect(upgraded.body.deliver).toBe(true)
    expect(upgraded.body.record).toMatchObject({ action: 'inserted', decision: 'delivered' })
    expect(await rowCount()).toBe(1)
  })

  it('数据缺失（quality C）：落 missing 留痕，不计入 delivered 配额', async () => {
    await clearRows()
    const { body } = await post({
      level: 'LA-2',
      type: 'dq_missing',
      nightDate: '2026-03-11',
      at: iso(10),
      quality: 'C',
    })
    expect(body.suppressReason).toBe('missing')
    expect(body.record).toMatchObject({ action: 'inserted', decision: 'missing' })

    const state = await get(`at=${encodeURIComponent(iso(10))}`)
    expect(state.body.counts.deliveredToday).toBe(0)
    expect(state.body.remaining).toBe(2)
  })

  it('非安全类每日上限：同一天第 3 条被 budget 抑制', async () => {
    await clearRows()
    const base = { nightDate: '2026-03-11', at: iso(10) }
    expect((await post({ ...base, level: 'LA-2', type: 'a' })).body.deliver).toBe(true)
    expect((await post({ ...base, level: 'LA-2', type: 'b' })).body.deliver).toBe(true)
    const third = await post({ ...base, level: 'LA-2', type: 'c' })
    expect(third.body.suppressReason).toBe('budget')
    expect(third.body.record.action).toBe('skipped')
  })

  it('非法入参：级别 / 日期 / 缺失字段都 400', async () => {
    expect((await post({ level: 'LA-9', type: 'x', nightDate: '2026-03-11' })).status).toBe(400)
    expect((await post({ level: 'LA-2', type: 'x', nightDate: '2026/03/11' })).status).toBe(400)
    expect((await post({ level: 'LA-2', nightDate: '2026-03-11' })).status).toBe(400)
  })
})
