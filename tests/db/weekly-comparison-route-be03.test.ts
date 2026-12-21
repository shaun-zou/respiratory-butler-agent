/**
 * BE-03 · 周报对比基线接口（M2-2；FR-RPT-05 / S2）。
 *
 * 走真实路由 + 真实 PGlite，锁定：
 * - 对比窗口与 /api/reports/weekly 完全一致（同一 14 晚口径、同一样本晚数）；
 * - 不足 14 晚仍回退绝对标准并标注「还需 N 晚」，行为不变；
 * - 无数据/无设备时不写 0、不推测，缺失一律 null；
 * - 人群对比：周报位不出现，用户主动追问时因子来源不可标注降级为自身历史；
 * - AC-19：只有用户主动追问落 rpt_insight_followup，周报生成事件不重复上报。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getRuntimeDb } from '@/lib/db/runtime'
import { trackingEvents } from '@/lib/db/schema'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { MONTHLY_NOT_AVAILABLE_REASON, type WeeklyComparisonPayload } from '@/lib/reports/comparison'
import type { WeeklyReportPayload } from '@/lib/reports/weekly'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be03-comparison-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

type Handler = (req: Request) => Promise<Response>

let comparisonGet: Handler
let weeklyGet: Handler

beforeAll(async () => {
  const [comparison, weekly] = await Promise.all([
    import('@/app/api/reports/weekly/comparison/route'),
    import('@/app/api/reports/weekly/route'),
  ])
  comparisonGet = comparison.GET as Handler
  weeklyGet = weekly.GET as Handler
})

afterAll(async () => {
  const { client } = await getRuntimeDb()
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

async function fetchComparison(params: Record<string, string> = {}): Promise<{
  status: number
  body: { empty: boolean; comparison: WeeklyComparisonPayload }
}> {
  const qs = new URLSearchParams(params).toString()
  const res = await comparisonGet(new Request(`http://localhost/api/reports/weekly/comparison${qs ? `?${qs}` : ''}`))
  if (res.status !== 200) return { status: res.status, body: await res.json() }
  return { status: res.status, body: await res.json() }
}

async function followupRows() {
  const { db } = await getRuntimeDb()
  return db.select().from(trackingEvents).where(eq(trackingEvents.eventName, 'rpt_insight_followup'))
}

describe('BE-03 · 14 晚口径与周报同源', () => {
  it('对比窗口与 /api/reports/weekly 完全一致，样本晚数一致', async () => {
    const { status, body } = await fetchComparison()
    const weeklyRes = await weeklyGet(new Request('http://localhost/api/reports/weekly'))
    const weekly = (await weeklyRes.json()) as WeeklyReportPayload

    expect(status).toBe(200)
    expect(body.empty).toBe(false)
    expect(body.comparison.windowNights).toBe(DEFAULT_WINDOW_NIGHTS)
    expect(body.comparison.window).toEqual(weekly.window)
    expect(body.comparison.sampleNights).toBe(weekly.sampleNights)
    expect(body.comparison.caliber.sampleNights).toBe(weekly.sampleNights)
    expect(body.comparison.self.map((s) => s.metric)).toEqual(['usage', 'ahi', 'leak'])
    expect(body.comparison.isPlaceholder).toBe(true)
  })

  it('种子最近 14 晚含 C/D 级：仍回退绝对标准并标注，不改 M1 行为', async () => {
    const { body } = await fetchComparison()
    const comparison = body.comparison
    // 种子最后 14 晚含 1 个 short(C) 与 2 个 dirty(D)，A/B 级不足 14 晚
    expect(comparison.sampleNights).toBeLessThan(DEFAULT_WINDOW_NIGHTS)

    for (const item of comparison.self) {
      expect(item.baseline.windowNights).toBe(item.sampleNights)
      if (item.windowAverage === null) {
        expect(item.text).toContain('没有可用的')
        continue
      }
      expect(item.baseline.isAbsoluteFallback).toBe(true)
      expect(item.baseline.nightsNeeded).toBe(DEFAULT_WINDOW_NIGHTS - item.sampleNights)
      expect(item.note).toContain('个人基线未建立')
      expect(item.note).toContain(`还差 ${item.baseline.nightsNeeded} 晚`)
    }
  })

  it('无治疗夜设备：缺失一律 null，不写 0', async () => {
    const { body } = await fetchComparison({ device: 'SIM-404' })
    expect(body.empty).toBe(true)
    expect(body.comparison.window).toEqual({ from: '', to: '' })
    expect(body.comparison.sampleNights).toBe(0)
    for (const item of body.comparison.self) {
      expect(item.windowAverage).toBeNull()
      expect(item.windowAverageText).toBeNull()
      expect(item.baselineDeviation).toBeNull()
      expect(item.text).toBe(`本周没有可用的${item.label}数据，不参与对比。`)
    }
  })
})

describe('BE-03 · 人群对比门槛（AC-19 / FR-RPT-05）', () => {
  it('周报位默认不出现人群对比，且不落报告事件（归 BE-01）', async () => {
    const { body } = await fetchComparison()
    expect(body.comparison.population.status).toBe('not_requested')
    expect(body.comparison.population.available).toBe(false)
    expect(body.comparison.population.note).toContain('只在月报或你主动询问时出现')
    expect(await followupRows()).toHaveLength(0)
  })

  it('用户主动追问：来源不可标注 → 降级自身历史，并落 rpt_insight_followup', async () => {
    const { body } = await fetchComparison({ surface: 'user_ask' })
    const population = body.comparison.population
    expect(population.status).toBe('source_unavailable')
    expect(population.available).toBe(false)
    expect(population.source).toBeNull()
    expect(population.sampleSize).toBeNull()
    expect(population.note).toBe('暂无可靠人群参照，只做自身历史对比。')
    for (const item of population.items) {
      expect(item.currentValue).toBeNull()
      expect(item.p25).toBeNull()
      expect(item.band).toBeNull()
      expect(item.text).toBeNull()
    }
    // 自身历史仍完整
    expect(body.comparison.self.some((s) => s.windowAverage !== null)).toBe(true)

    const rows = await followupRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.common).toMatchObject({ user_id: 'u-seed-1', cohort: 'PB-2', session_id: 's-unspecified' })
    expect(rows[0]?.props).toMatchObject({
      followup_type: 'population_compare',
      // 后续动作由 BE-06 回填；本次未发生，固定 null
      followup_action: null,
      report_type: 'weekly',
      surface: 'user_ask',
      population_status: 'source_unavailable',
      window_nights: DEFAULT_WINDOW_NIGHTS,
      sample_nights: body.comparison.sampleNights,
    })
  })

  it('月报 30 天口径未落地：surface=monthly 返回 400 + 可判别 reason，不用 14 晚冒充', async () => {
    const res = await comparisonGet(
      new Request('http://localhost/api/reports/weekly/comparison?surface=monthly'),
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string; reason: string; detail: string }
    expect(body.reason).toBe(MONTHLY_NOT_AVAILABLE_REASON)
    expect(body.reason).toBe('monthly_not_available')
    expect(body.detail).toContain('30 天')
    expect(body.detail).toContain('FR-RPT-03')
    // 未实现就不产生任何对比载荷与追问事件
    expect(body).not.toHaveProperty('comparison')
    expect(await followupRows()).toHaveLength(1)
  })

  it('非法 surface 直接拒绝，不静默降级', async () => {
    const res = await comparisonGet(new Request('http://localhost/api/reports/weekly/comparison?surface=dashboard'))
    expect(res.status).toBe(400)
  })
})
