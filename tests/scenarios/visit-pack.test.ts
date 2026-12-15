import { describe, expect, it } from 'vitest'
import {
  AI_DISCLOSURE,
  DATA_SOURCE_STATEMENT,
  buildVisitPack,
  exportVisitPackJson,
  maskIdentity,
} from '@/lib/scenarios/visit-pack'
import type { NightMetrics } from '@/lib/rules/metrics'
import type { NightEvent } from '@/lib/rules/events'

const GENERATED_AT = new Date('2026-03-12T08:00:00Z')

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

const NIGHTS = [night('2026-03-09'), night('2026-03-10'), night('2026-03-11', { ahi: null, quality: 'C' })]

const EVENTS: NightEvent[] = [
  {
    type: 'leak_spike',
    nightDate: '2026-03-10',
    startTs: new Date('2026-03-10T01:00:00Z'),
    endTs: new Date('2026-03-10T01:40:00Z'),
    dataCompleteness: 0.9,
    status: 'confirmed',
    mergedCount: 1,
    crossNightStreak: 2,
  },
]

function pack(over: Parameters<typeof buildVisitPack>[0] = { userId: 'u-123456', nights: NIGHTS }) {
  return buildVisitPack({ generatedAt: GENERATED_AT, events: EVENTS, questions: ['需要复查压力设置吗'], ...over })
}

describe('复诊材料 · 板块齐全（FR-CHR-04 / FR-RPT-09）', () => {
  it('四个板块齐全', () => {
    const p = pack()
    expect(p.sections.map((s) => s.key)).toEqual(['overview', 'trend', 'events', 'questions'])
    expect(p.sections.map((s) => s.title)).toEqual(['使用概况', '指标趋势', '异常事件清单', '待咨询问题清单'])
  })

  it('使用概况含统计区间、样本晚数、平均时长与依从性', () => {
    const p = pack()
    const labels = p.sections[0]!.rows.map((r) => r.label)
    expect(labels).toContain('统计区间')
    expect(labels).toContain('有效样本晚数')
    expect(labels).toContain('平均使用时长')
    expect(labels).toContain('依从性')
  })

  it('指标趋势逐夜列出且 C 级夜不填 0', () => {
    const p = pack()
    const trend = p.sections[1]!
    expect(trend.rows).toHaveLength(3)
    expect(trend.rows[2]!.value).toContain('无有效数据')
    expect(trend.rows[2]!.value).toContain('数据质量 C')
  })

  it('异常事件清单含起止时间与状态', () => {
    const p = pack()
    const row = p.sections[2]!.rows[0]!
    expect(row.label).toContain('漏气升高')
    expect(row.value).toContain('01:00–01:40')
    expect(row.value).toContain('已确认')
  })

  it('无事件时明确说明', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: NIGHTS, generatedAt: GENERATED_AT })
    expect(p.sections[2]!.rows[0]!.value).toContain('未识别到异常事件')
  })

  it('待咨询问题清单逐条列出', () => {
    const p = pack()
    expect(p.sections[3]!.rows[0]!.value).toBe('需要复查压力设置吗')
  })
})

describe('复诊材料 · 硬约束', () => {
  it('字段逐项可见可勾选', () => {
    const p = pack()
    const rows = p.sections.flatMap((s) => s.rows)
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(typeof r.selected).toBe('boolean')
    expect(p.selectableFields.length).toBe(rows.length)
  })

  it('未勾选的字段仍然可见但不导出', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      selectedFields: ['统计区间'],
    })
    const overview = p.sections[0]!
    expect(overview.rows.find((r) => r.label === '统计区间')!.selected).toBe(true)
    expect(overview.rows.find((r) => r.label === '设备')!.selected).toBe(false)
    const exported = JSON.parse(exportVisitPackJson(p)) as { sections: Array<{ rows: unknown[] }> }
    expect(exported.sections[0]!.rows).toHaveLength(1)
  })

  it('含数据来源声明', () => {
    const p = pack()
    expect(p.sourceStatement).toBe(DATA_SOURCE_STATEMENT)
    expect(p.html).toContain(DATA_SOURCE_STATEMENT)
  })

  it('带 AI 属性标识与非医疗建议字样（AC-06）', () => {
    const p = pack()
    expect(p.aiDisclosure).toBe(AI_DISCLOSURE)
    expect(p.html).toContain('非医疗建议')
    expect(p.html).toContain('健康管理助手')
  })

  it('身份字段默认脱敏', () => {
    expect(maskIdentity('u-123456')).toBe('u-***56')
    expect(maskIdentity('abc')).toBe('***')
    const p = pack()
    expect(p.identity.masked).toBe('u-***56')
    expect(p.html).not.toContain('u-123456')
  })

  it('版式占位带「示例」角标', () => {
    const p = pack()
    expect(p.layout.badge).toBe('示例')
    expect(p.html).toContain('示例')
  })
})

describe('复诊材料 · 导出', () => {
  it('打印版 HTML 为 A4 且含勾选框', () => {
    const p = pack()
    expect(p.html).toContain('@page')
    expect(p.html).toContain('size: A4')
    expect(p.html).toContain('type="checkbox"')
  })

  it('结构化 JSON 导出含规则版本与声明', () => {
    const p = pack()
    const json = JSON.parse(exportVisitPackJson(p)) as Record<string, unknown>
    expect(json.ruleVersion).toBe('v1')
    expect(json.sourceStatement).toBe(DATA_SOURCE_STATEMENT)
    expect(json.aiDisclosure).toBe(AI_DISCLOSURE)
    expect(json.identity).toEqual({ masked: 'u-***56' })
  })

  it('无数据时不出 0 值', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: [], generatedAt: GENERATED_AT })
    const overview = p.sections[0]!
    expect(overview.rows.find((r) => r.label === '统计区间')!.value).toBe('暂无数据')
    expect(overview.rows.find((r) => r.label === '平均使用时长')!.value).toBe('暂无数据')
    expect(p.sections[1]!.rows).toHaveLength(0)
  })

  it('HTML 转义用户输入', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      questions: ['<script>alert(1)</script>'],
    })
    expect(p.html).not.toContain('<script>')
    expect(p.html).toContain('&lt;script&gt;')
  })
})
