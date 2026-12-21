/**
 * UI-3 晨间主线（PG-01 / PG-02 / PG-03 / PG-25，规范 §4.4/§5.1/§5.2；AC-09/13/14）。
 *
 * 页面结构沿用 tests/ui 既有做法（读源码做确定性断言），展示口径直接单测纯映射函数；
 * 不引入浏览器与 E2E 框架。阈值、话术原文与判定语义不在本测试范围内，也不得在此改写。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMorningView, PARTIAL_NOTE } from '@/lib/reports/morning-view'
import { missingMetricText } from '@/lib/scenarios/aa4-morning'
import type { MorningReportPayload } from '@/lib/reports/morning'

function source(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

function payload(over: Partial<MorningReportPayload> = {}): MorningReportPayload {
  return {
    nightDate: '2026-03-10',
    usage: '6.3 小时',
    ahi: '5.2',
    leakP95: '26 L/min',
    quality: 'A',
    grade: 'WATCH',
    gradeLabel: '需关注',
    reasons: [{ code: 'R-LEAK', field: 'leak_p95', detail: '漏气 P95 连续 2 晚高于关注阈值' }],
    sampleNights: 14,
    window: '02/25–03/10',
    lastUpdate: '2026-03-11T07:05:00.000Z',
    ruleVersion: 'RULE-1.2.0',
    branch: 'normal',
    conclusion: '漏气比你的基线高 5 L/min，可以先检查面罩贴合。',
    advice: '今晚戴机前先把面罩贴合检查一遍。',
    followUps: ['AHI 是什么意思', '昨晚漏气为什么偏高', '这周趋势怎么样'],
    lines: ['', ''],
    metrics: [
      { key: 'usage', label: '使用时长', value: '6.3 小时', available: true, field: 'usage_minutes' },
      { key: 'ahi', label: 'AHI', value: '5.2', available: true, field: 'event_index' },
      { key: 'leak', label: '漏气 P95', value: '26 L/min', available: true, field: 'leak_p95' },
    ],
    spo2Link: null,
    trace: {
      fields: ['usage_minutes', 'event_index', 'leak_p95'],
      range: { from: '2026-02-25', to: '2026-03-10' },
      sampleNights: 14,
      ruleVersion: 'RULE-1.2.0',
      quality: 'A',
      caliberNote: '设备端口径，可能与医院睡眠监测不同。',
    },
    isPlaceholder: true,
    ...over,
  }
}

describe('PG-01 首页 · 分区顺序与入口落点（§4.4/§4.6）', () => {
  const home = source('page.tsx')

  it('分区顺序固定：摘要 → 今晚要做的 → 你可以这样问 → 你可以做什么 → 输入框', () => {
    const markers = [
      '<SummaryCard',
      '<Section title="今晚要做的"',
      '<Section title="你可以这样问">',
      '<Section title="你可以做什么"',
      'placeholder="问点什么…"',
    ]
    const order = markers.map((k) => home.indexOf(k))
    for (const [i, index] of order.entries()) {
      expect(index, `缺少区块：${markers[i]}`).toBeGreaterThan(-1)
      if (i > 0) expect(index).toBeGreaterThan(order[i - 1]!)
    }
  })

  it('5 个功能入口按 §4.4 落点，第 6 项是输入框', () => {
    expect(home).toContain("href: '/readiness'")
    expect(home).toContain("href: '/using'")
    expect(home).toContain("href: '/reports/morning'")
    expect(home).toContain("href: '/reports/visit-pack'")
    expect(home).toContain("href: '/lifestyle'")
    expect(home).toContain('也可以直接在下方输入框提问。')
  })

  it('生活方式按 PG-16 打开独立页，不再标「暂未开放」', () => {
    expect(home).toMatch(/href: '\/lifestyle'[^\n]*label: '生活方式'[^\n]*status: '本周计划'/)
    expect(home).not.toMatch(/生活方式[^\n]*暂未开放/)
    expect(home).not.toMatch(/opacity-\d|pointer-events-none|cursor-not-allowed/)
  })

  it('今晚要做的 ≤3 条，每条一句动作 + 一个按钮', () => {
    const block = home.slice(home.indexOf('const TODOS'), home.indexOf('interface ChurnState'))
    expect((block.match(/label:/g) ?? []).length).toBeLessThanOrEqual(3)
    expect((block.match(/action:/g) ?? []).length).toBeLessThanOrEqual(3)
  })

  it('睡前清单不显示 3/5，读不到本地状态时只说「3 项待完成」（Q9）', () => {
    expect(home).not.toContain('3/5')
    expect(home).toContain('3 项待完成')
    expect(home).toContain('readinessDetail')
    expect(home).toContain('rowDoneCount')
  })

  it('「昨夜未使用」与「未绑定」区分：空态出口是记录感受，不是去配对', () => {
    expect(home).toContain("action={{ label: '记录昨晚感受', href: '/disconnect' }}")
    expect(home).not.toMatch(/昨夜未使用[\s\S]{0,80}去配对/)
  })

  it('摘要卡自带「看详情」与「依据」两个出口（§5.1.2）', () => {
    expect(home).toContain('primaryAction="看详情"')
    expect(home).toContain('onTrace={() => router.push(\'/reports/trace?scope=morning\')}')
  })

  it('输入框空值不发，提交后带问题进对话', () => {
    expect(home).toContain('if (q.length === 0) return')
    expect(home).toMatch(/router\.push\(`\/chat\?q=\$\{encodeURIComponent\(q\)\}`\)/)
  })

  it('SA-1 独立一行且带示例数据标注', () => {
    expect(home).toContain("disclaimerText('SA-1', { short: true })")
    expect(home).toContain('<PlaceholderBadge')
  })
})

describe('PG-02 晨间摘要 · 报告页硬规则（§5.0/§5.2.2）', () => {
  const page = source('reports/morning/page.tsx')

  it('页脚三件套：数据范围与夜晚数、最近更新、计算方式', () => {
    expect(page).toMatch(/数据范围[\s\S]{0,80}夜晚可用/)
    expect(page).toMatch(/最近更新[\s\S]{0,60}计算方式/)
  })

  it('声明固定 SA-2 + SA-3，且 SA-3 在末尾', () => {
    expect(page).toContain("disclaimerText('SA-2'")
    const sa2 = page.indexOf("disclaimerText('SA-2'")
    const sa3 = page.indexOf("disclaimerText('SA-3'")
    expect(sa2).toBeGreaterThan(-1)
    expect(sa3).toBeGreaterThan(sa2)
  })

  it('一键追问沿用当前报告上下文', () => {
    expect(page).toContain('{view.followUps.map')
    expect(page).toContain('不需要重新描述背景')
  })

  it('依据不齐全时不出结论，给溯源出口', () => {
    expect(page).toContain('trace.conclusionAllowed')
    expect(page).toMatch(/依据不完整[\s\S]{0,120}\/reports\/trace\?scope=morning/)
  })
})

describe('PG-03 指标详情 · 基线与术语卡（§5.2.3）', () => {
  const page = source('reports/metric/page.tsx')

  it('三段式与术语卡在页面内，不跳页', () => {
    expect(page).toContain('个体基线')
    expect(page).toContain('术语卡')
    expect(page).toContain("Section title=\"常见原因\"")
  })

  it('基线未建立时明示还需几晚，并按绝对标准对比', () => {
    expect(page).toMatch(/还需[\s\S]{0,40}晚[\s\S]{0,40}绝对标准/)
  })

  it('缺失值不填 0，逐晚列表用文字说明', () => {
    expect(page).toContain('无有效数据')
    expect(page).toContain('不按 0 计算')
  })

  it('报告页声明为 SA-2 + SA-3', () => {
    expect(page).toContain("disclaimerText('SA-2'")
    expect(page).toContain("disclaimerText('SA-3'")
  })
})

describe('PG-25 结论溯源 · 三件套齐全才出结论（§5.2.4）', () => {
  const page = source('reports/trace/page.tsx')

  it('依据条目、数据范围、计算方式三段齐全', () => {
    expect(page).toContain('依据条目')
    expect(page).toContain('数据范围与计算方式')
    expect(page).toContain('计算方式版本')
    expect(page).toContain('有数据的夜晚')
  })

  it('缺项时明确不展示结论，并给追问出口', () => {
    expect(page).toMatch(/这条结论先不展示/)
    expect(page).toContain('去对话追问')
  })
})

describe('晨间展示口径 · 只映射不重算（AC-09）', () => {
  it('A 级：正常出结论，不进 B 级样本标注', () => {
    const view = buildMorningView(payload())
    expect(view.kind).toBe('ready')
    expect(view.sampleNote).toBeNull()
    expect(view.conclusion).toBe('漏气比你的基线高 5 L/min，可以先检查面罩贴合。')
    expect(view.metrics.map((m) => m.value)).toEqual(['6.3 小时', '5.2', '26 L/min'])
  })

  it('B 级：结论前标「基于 N 晚样本」，不隐藏结论', () => {
    const view = buildMorningView(payload({ quality: 'B', sampleNights: 5 }))
    expect(view.kind).toBe('ready')
    expect(view.sampleNote).toBe('基于 5 晚样本')
    expect(view.conclusion).not.toBeNull()
  })

  it('C/D 级：不出结论，只给核对说明', () => {
    for (const quality of ['C', 'D'] as const) {
      const view = buildMorningView(payload({ quality }))
      expect(view.kind).toBe('partial')
      expect(view.conclusion).toBeNull()
      expect(view.conclusionNote).toBe(PARTIAL_NOTE)
    }
  })

  it('未使用：说明昨晚情况，给对话出口', () => {
    const view = buildMorningView(payload({ branch: 'not_used' }))
    expect(view.kind).toBe('empty')
    expect(view.conclusion).toBeNull()
    expect(view.action?.href.startsWith('/chat?q=')).toBe(true)
  })

  it('设备离线 / 数据缺失：给检查设备接连接口，不用 0 冒充', () => {
    const view = buildMorningView(
      payload({
        branch: 'device_offline',
        usage: null,
        ahi: null,
        leakP95: null,
        metrics: [
          { key: 'usage', label: '使用时长', value: null, available: false, field: 'usage_minutes' },
          { key: 'ahi', label: 'AHI', value: null, available: false, field: 'event_index' },
          { key: 'leak', label: '漏气 P95', value: null, available: false, field: 'leak_p95' },
        ],
      }),
    )
    expect(view.kind).toBe('empty')
    expect(view.action).toEqual({ label: '检查设备连接', href: '/setup' })
    for (const metric of view.metrics) {
      expect(metric.value).toBe(missingMetricText('device_offline'))
      expect(metric.value).not.toBe('0')
      expect(metric.value).not.toBe('—')
    }
  })

  it('一键追问带编码后的问题，直接进对话', () => {
    const view = buildMorningView(payload())
    expect(view.followUps).toHaveLength(3)
    expect(view.followUps[0]?.href).toBe(`/chat?q=${encodeURIComponent('AHI 是什么意思')}`)
  })

  it('不使用感叹号与评判词（语气规则 §3.2）', () => {
    const view = buildMorningView(payload())
    const text = [view.conclusion ?? '', view.advice ?? '', view.conclusionNote ?? ''].join('')
    expect(text).not.toMatch(/！|失败|不达标|赶紧/)
  })
})
