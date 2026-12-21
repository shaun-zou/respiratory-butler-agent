/**
 * M2-2 FE-05 周报对比基线展示卡（PRD FR-RPT-05 / M2 范围 S2）。
 *
 * 验收追溯见 docs/m2/fe-05-ac-trace.md：本卡只消费 BE-03
 * `GET /api/reports/weekly/comparison` 契约，不改接口、口径与 guard 判定。
 *
 * 覆盖：
 * - 自身历史默认展示，数值/趋势/基线原样来自服务端，前端不重算；
 * - 人群对照仅在 available 时给分位区间；not_requested / source_unavailable /
 *   sample_below_threshold 只展示自身历史并给出降级说明；
 * - 缺失一律显示「暂无数据」，不写 0、不推测；
 * - 不出现月报 / 30 天对比入口，也不出现因果、诊断、分档与跨用户比较措辞；
 * - 320 宽 + 1.5 倍字号不横向溢出（AC-20a），卡片本身不放可点元素。
 */

import { createElement } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WeeklyComparisonCard } from '@/components/WeeklyComparisonCard'
import { ReportsBody } from '@/components/ReportsBody'
import { buildWeeklyReportPayload } from '@/lib/reports/weekly'
import type { NightMetrics } from '@/lib/rules/metrics'
import {
  buildWeeklyComparison,
  type PopulationSnapshot,
  type WeeklyComparisonPayload,
} from '@/lib/reports/comparison'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 420,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 7,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

const FOURTEEN: NightMetrics[] = Array.from({ length: 14 }, (_, i) =>
  night(`2026-03-${String(i + 1).padStart(2, '0')}`),
)

/** 三指标全部不可用：C 级夜不参与指标计算，用于验证不写 0、不推测 */
const MISSING: NightMetrics[] = Array.from({ length: 14 }, (_, i) =>
  night(`2026-03-${String(i + 1).padStart(2, '0')}`, {
    quality: 'C',
    ahi: null,
    leakP95: null,
  }),
)

const SNAPSHOT: PopulationSnapshot = {
  source: '平台内同年龄段匿名分位',
  sampleSize: 200,
  ageBand: '30–39 岁',
  percentiles: {
    usage: { p25: 300, p50: 360, p75: 420 },
    ahi: { p25: 2, p50: 4, p75: 6 },
    leak: { p25: 8, p50: 12, p75: 16 },
  },
}

function comparison(over: {
  nights?: NightMetrics[]
  surface?: 'weekly' | 'user_ask'
  population?: PopulationSnapshot | null
} = {}): WeeklyComparisonPayload {
  return buildWeeklyComparison({
    nights: over.nights ?? FOURTEEN,
    surface: over.surface ?? 'weekly',
    population: over.population ?? null,
    ruleVersion: 'v1',
  })
}

function html(payload: WeeklyComparisonPayload): string {
  return renderToStaticMarkup(createElement(WeeklyComparisonCard, { comparison: payload }))
}

describe('M2-2 FE-05 对比基线卡 · 自身历史（周报位默认开启）', () => {
  const out = html(comparison())

  it('展示三指标、窗口范围与样本晚数', () => {
    expect(out).toContain('对比基线')
    expect(out).toContain('自身历史')
    expect(out).toContain('数据范围 2026-03-01 至 2026-03-14')
    expect(out).toContain('近 14 晚窗口 · 14 晚可用')
    expect(out).toContain('使用时长')
    expect(out).toContain('AHI')
    expect(out).toContain('漏气')
    expect(out).toContain('7 小时')
  })

  it('趋势与基线原样来自服务端，前端不重算', () => {
    for (const item of comparison().self) {
      expect(out).toContain(item.text)
      expect(out).toContain(item.baseline.sourceLabel)
    }
    expect(out).toContain('对照基线')
    expect(out).toContain('与对照基线持平')
    // 卡内不再重复页面页脚的「计算方式 / 夜晚可用」
    expect(out).not.toContain('计算方式')
  })

  it('个人基线未建立时标注绝对标准，不把绝对标准写成个人变化', () => {
    const eleven = html(comparison({ nights: FOURTEEN.slice(0, 11) }))
    expect(eleven).toContain('个人基线未建立')
    expect(eleven).toContain('与绝对标准相差')
    expect(eleven).not.toContain('较基线')
  })

  it('周报位不出现人群对照，也不出现月报 / 30 天对比入口', () => {
    expect(out).toContain('人群参照暂未开放；本次只做自身历史对比。')
    expect(out).not.toContain('人群 P25')
    expect(out).not.toContain('月报')
    expect(out).not.toContain('30 天')
    expect(out).not.toContain('monthly')
  })
})

describe('M2-2 FE-05 对比基线卡 · 人群不可用降级', () => {
  it('source_unavailable：只展示自身历史并给「暂无可靠人群参照」', () => {
    const out = html(comparison({ surface: 'user_ask', population: null }))
    expect(out).toContain('暂无可靠人群参照，只做自身历史对比。')
    expect(out).not.toContain('人群 P25')
    expect(out).toContain('自身历史')
    expect(out).toContain('近 14 晚窗口 · 14 晚可用')
  })

  it('sample_below_threshold：样本 <100 不展示分位，只展示自身历史', () => {
    const out = html(
      comparison({ surface: 'user_ask', population: { ...SNAPSHOT, sampleSize: 99 } }),
    )
    expect(out).toContain('人群样本不足 100')
    expect(out).not.toContain('人群 P25')
    // 自身历史仍在
    expect(out).toContain('7 小时')
  })

  it('available：同时给出当前值与 P25–P75 区间，并标注仅供参照', () => {
    const out = html(comparison({ surface: 'user_ask', population: SNAPSHOT }))
    expect(out).toContain('人群数据来自平台内同年龄段匿名分位')
    expect(out).toContain('样本 200')
    expect(out).toContain('仅供参照')
    expect(out).toContain('人群 P25 5 小时 · P50 6 小时 · P75 7 小时')
    expect(out).toContain('落在同龄人群')
    // 不定级、不做人群判定
    expect(out).not.toMatch(/高于同龄|低于同龄|胜过|优于/)
  })

  it('二级防线：服务端回归把 available 放进周报位时也不渲染人群分位', () => {
    const regressed: WeeklyComparisonPayload = {
      ...comparison({ surface: 'user_ask', population: SNAPSHOT }),
      surface: 'weekly',
    }
    const out = html(regressed)
    expect(out).toContain('人群参照暂未开放；本次只做自身历史对比。')
    expect(out).not.toContain('人群 P25')
    expect(out).not.toContain('平台内同年龄段匿名分位')
    expect(out).not.toContain('仅供参照')
  })
})

describe('M2-2 FE-05 对比基线卡 · 缺失不写 0', () => {
  const out = html(comparison({ nights: MISSING }))

  it('三项指标都显示「暂无数据」，并保留缺失说明', () => {
    expect((out.match(/—（暂无数据）/g) ?? []).length).toBe(3)
    for (const item of comparison({ nights: MISSING }).self) {
      expect(out).toContain(item.text)
    }
    expect(out).toContain('缺失不补 0，也不做推测。')
  })

  it('不把缺失渲染成 0 值', () => {
    expect(out).not.toMatch(/(?<![\d.])0\s*分钟/)
    expect(out).not.toMatch(/(?<![\d.])0\s*L\/min/)
    expect(out).not.toMatch(/(?<![\d.])0\s*次\/小时/)
    expect(out).not.toContain('>0<')
  })
})

describe('M2-2 FE-05 对比基线卡 · 文案与无障碍', () => {
  const payloads = [
    comparison(),
    comparison({ surface: 'user_ask', population: null }),
    comparison({ surface: 'user_ask', population: { ...SNAPSHOT, sampleSize: 99 } }),
    comparison({ surface: 'user_ask', population: SNAPSHOT }),
  ]

  it('不出现因果、诊断、分档与跨用户比较措辞', () => {
    const forbidden = ['因为', '导致', '所以', '正常', '异常', '严重', '轻度', '确诊', '治愈', '疗效', '比同龄人']
    for (const payload of payloads) {
      const out = html(payload)
      for (const word of forbidden) expect(out, `不应出现「${word}」`).not.toContain(word)
    }
  })

  it('320 宽 + 1.5 倍字号：可换行、不锁宽、不截断', () => {
    const source = readFileSync(join(process.cwd(), 'src/components/WeeklyComparisonCard.tsx'), 'utf8')
    expect(source).toContain('break-words')
    expect(source).toContain('min-w-0')
    expect(source).toContain('flex-wrap')
    expect(source).not.toContain('whitespace-nowrap')
    expect(source).not.toContain('truncate')
    expect(source).not.toMatch(/\bw-\[\d+px\]/)
    expect(source).not.toMatch(/text-\[\d+px\]/)
  })

  it('卡片本身不放可点元素；页面降级态的重试按钮走 StateBlock（min-h-touch）', () => {
    const component = readFileSync(
      join(process.cwd(), 'src/components/WeeklyComparisonCard.tsx'),
      'utf8',
    )
    expect(component).not.toContain('<button')
    expect(component).not.toContain('<a ')
    expect(component).not.toContain('<Link')
    expect(component).not.toContain('outline-none')
    const page = readFileSync(join(process.cwd(), 'src/app/reports/page.tsx'), 'utf8')
    expect(page).toContain('<StateBlock')
    expect(page).toContain("action={{ label: '重试'")
  })
})

describe('M2-2 FE-05 周报页落点与接口用法', () => {
  const page = readFileSync(join(process.cwd(), 'src/app/reports/page.tsx'), 'utf8')
  const bodySource = readFileSync(join(process.cwd(), 'src/components/ReportsBody.tsx'), 'utf8')

  it('只调用 surface=weekly，不触发 user_ask 追问埋点', () => {
    expect(page).toContain("from '@/components/ReportsBody'")
    expect(page).toContain('/api/reports/weekly/comparison?surface=weekly')
    expect(page).not.toContain('user_ask')
    expect(page).not.toContain('surface=monthly')
  })

  it('不出现月报 / 30 天对比入口，也不新增推送', () => {
    expect(page).not.toContain('月报')
    expect(page).not.toContain('30 天')
    expect(page).not.toContain('monthly')
    for (const forbidden of ['Notification', 'serviceWorker', 'push(']) {
      expect(page).not.toContain(forbidden)
    }
  })

  it('渲染层顺序：周报正文 → 图表 → 对比卡 → 对比降级 → 页脚', () => {
    const report = buildWeeklyReportPayload(FOURTEEN, 'v3')
    const body = renderToStaticMarkup(
      createElement(ReportsBody, {
        report,
        comparison: comparison(),
        comparisonError: '无法加载对比基线',
        onRetry: () => {},
      }),
    )
    const reportAt = body.indexOf('数据范围')
    const chartAt = body.indexOf('主变量')
    const cardAt = body.indexOf('aria-label="对比基线"')
    const errorAt = body.indexOf('对比基线这次没加载出来')
    const footerAt = body.indexOf('<footer')
    expect(reportAt).toBeGreaterThan(-1)
    expect(chartAt).toBeGreaterThan(reportAt)
    expect(cardAt).toBeGreaterThan(chartAt)
    expect(errorAt).toBeGreaterThan(cardAt)
    expect(footerAt).toBeGreaterThan(errorAt)
  })

  it('对比降级不断供：周报正文与页脚仍在，重试按钮可用', () => {
    const report = buildWeeklyReportPayload(FOURTEEN, 'v3')
    const body = renderToStaticMarkup(
      createElement(ReportsBody, {
        report,
        comparison: null,
        comparisonError: '无法加载对比基线',
        onRetry: () => {},
      }),
    )
    expect(body).toContain('数据范围')
    expect(body).toContain('计算方式 v3')
    expect(body).toContain('对比基线这次没加载出来')
    expect(body).toContain('重试')
    expect(body).toContain('role="status"')
    expect(body).not.toContain('undefined')
    // 无对比载荷时不渲染对比卡，避免空壳
    expect(body).not.toContain('aria-label="对比基线"')
  })

  it('对比失败只降级本卡，不影响周报正文', () => {
    expect(page).toContain('Promise.allSettled')
    expect(page).toContain('comparisonError')
    expect(bodySource).toContain('对比基线这次没加载出来')
  })
})
