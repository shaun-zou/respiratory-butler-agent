/**
 * 演示触发：`?demo=lapse`（T5 / BB-5）。
 *
 * 只验证演示注入与生产忽略；真实判定仍走 detectLapseSignal，不新增阈值或规则。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { applyDemoLapse, demoLapseEnabled } from '@/lib/setup/demo-lapse'
import { detectLapseSignal } from '@/lib/scenarios/bb5-lapse'
import type { NightMetrics } from '@/lib/rules/metrics'

const ROUTE = readFileSync(join(process.cwd(), 'src/app/api/churn/scan/route.ts'), 'utf8')
const HOME = readFileSync(join(process.cwd(), 'src/app/page.tsx'), 'utf8')

function night(date: string, usageMinutes = 420): NightMetrics {
  return {
    nightDate: date,
    usageMinutes,
    adherenceOk: usageMinutes >= 240,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 7,
    segmentCount: 3,
    quality: 'A',
    isBackfilled: false,
  }
}

const NIGHTS = [
  night('2026-03-12'),
  night('2026-03-11'),
  night('2026-03-10'),
  night('2026-03-09'),
  night('2026-03-08'),
]

describe('demo=lapse 开关', () => {
  it('仅非生产生效：production 一律忽略', () => {
    expect(demoLapseEnabled({ APP_ENV: 'production' })).toBe(false)
    expect(demoLapseEnabled({ APP_ENV: '' })).toBe(true)
    expect(demoLapseEnabled({})).toBe(true)
  })

  it('把最近 3 晚置为未使用，其余夜晚保持真实记录', () => {
    const out = applyDemoLapse(NIGHTS)
    expect(out.find((n) => n.nightDate === '2026-03-12')?.usageMinutes).toBe(0)
    expect(out.find((n) => n.nightDate === '2026-03-10')?.usageMinutes).toBe(0)
    expect(out.find((n) => n.nightDate === '2026-03-09')?.usageMinutes).toBe(420)
  })

  it('注入后走同一 BB-5 识别，得到 no_use_3n', () => {
    expect(detectLapseSignal({ nights: NIGHTS, text: '' })).toBeNull()
    expect(detectLapseSignal({ nights: applyDemoLapse(NIGHTS), text: '' })?.signal).toBe('no_use_3n')
  })

  it('接口与首页接线：GET/POST 均识别 demo=lapse，首页自动建随访草稿', () => {
    expect(ROUTE).toContain("searchParams.get('demo') === 'lapse'")
    expect(ROUTE).toContain('demoLapseEnabled(process.env)')
    expect(ROUTE).toContain('applyDemoLapse')
    expect(HOME).toContain("params.get('demo') === 'lapse'")
    expect(HOME).toContain('&demo=lapse')
    expect(HOME).toContain('demo: true')
  })
})
