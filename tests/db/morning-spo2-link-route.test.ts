/**
 * RE-02 · 晨间摘要接口的血氧联动载荷（M2-1）。
 *
 * 走真实路由与真实 PGlite：验证 DATA-02 低氧夜能经 RE-02 输出联动判定，
 * 且近 14 夜窗口取数在接口侧保持可用（P1-2 读取收敛后仍能出样本晚数）。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SEED_HYPOXIA_INDEX, SEED_PLAN } from '@/lib/db/seed'
import type { MorningReportPayload } from '@/lib/reports/morning'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-re02-morning-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

const HYPOXIA_DATE = SEED_PLAN[SEED_HYPOXIA_INDEX]!.nightDate
const LATEST_DATE = SEED_PLAN.at(-1)!.nightDate

type Handler = (req: Request) => Promise<Response>

let morningGet: Handler

beforeAll(async () => {
  const morning = await import('@/app/api/reports/morning/route')
  morningGet = morning.GET as Handler
})

afterAll(async () => {
  const { getRuntimeDb } = await import('@/lib/db/runtime')
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

async function fetchMorning(night?: string): Promise<MorningReportPayload> {
  const url = night
    ? `http://localhost/api/reports/morning?night=${night}`
    : 'http://localhost/api/reports/morning'
  const res = await morningGet(new Request(url))
  expect(res.status).toBe(200)
  return (await res.json()) as MorningReportPayload
}

describe('晨间摘要接口 · RE-02 血氧联动', () => {
  it('最新正常夜：0 分钟为未达阈值，不触发联动', async () => {
    const body = await fetchMorning()
    expect(body.nightDate).toBe(LATEST_DATE)
    expect(body.spo2Link?.status).toBe('below_threshold')
    expect(body.spo2Link?.minutes).toBe(0)
    expect(body.spo2Link?.deliver).toBe(false)
  })

  it('低氧夜：按 88% / 12 分钟给出 AR-09 联动（夜间则只落库）', async () => {
    const body = await fetchMorning(HYPOXIA_DATE)
    expect(body.nightDate).toBe(HYPOXIA_DATE)
    expect(body.spo2Link?.ruleId).toBe('AR-09')
    expect(body.spo2Link?.level).toBe('LA-3')
    expect(body.spo2Link?.minutes).toBe(14)
    expect(body.spo2Link?.vars).toEqual({ spo2_minutes: 14 })
    // 具体出口取决于请求时刻：静默窗口内只落库，窗口外联动
    expect(['linked', 'night_record_only']).toContain(body.spo2Link?.status)
    expect(body.spo2Link?.threshold).toEqual({ spo2LowThreshold: 88, spo2LowMinutes: 12 })
  })

  it('近 14 夜窗口与样本晚数仍然可用（P1-2 收敛后不回归）', async () => {
    const body = await fetchMorning(HYPOXIA_DATE)
    expect(body.sampleNights).toBeGreaterThan(0)
    expect(body.sampleNights).toBeLessThanOrEqual(14)
    expect(body.trace.sampleNights).toBe(body.sampleNights)
  })
})
