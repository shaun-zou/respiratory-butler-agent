import { describe, expect, it } from 'vitest'
import {
  AI_DISCLOSURE,
  DATA_SOURCE_STATEMENT,
  PRINT_LAYOUT,
  buildVisitPack,
  estimatePrintPages,
  exportVisitPackJson,
  maskIdentity,
  parseVisitPackPreview,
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
  // 本节验证 PB-1/2 复诊分支；PB-3 就诊分支见文末单独用例
  return buildVisitPack({
    cohort: 'PB-2',
    generatedAt: GENERATED_AT,
    events: EVENTS,
    questions: ['需要复查压力设置吗'],
    ...over,
  })
}

describe('复诊材料 · 板块齐全（FR-CHR-04 / FR-RPT-09）', () => {
  it('四个板块齐全', () => {
    const p = pack()
    expect(p.sections.map((s) => s.key)).toEqual(['overview', 'trend', 'events', 'questions'])
    expect(p.sections.map((s) => s.title)).toEqual(['使用概况', '指标趋势', '异常事件', '待咨询问题'])
  })

  it('使用概况含统计区间、样本晚数、平均时长与依从性', () => {
    const p = pack()
    const labels = p.sections[0]!.rows.map((r) => r.label)
    expect(labels).toContain('统计区间')
    expect(labels).toContain('有数据的夜晚数')
    expect(labels).toContain('平均使用时长')
    expect(labels).toContain('使用达标情况')
  })

  it('使用概况含最近上报，页脚四件套齐全（Q6）', () => {
    const p = pack({ userId: 'u-123456', nights: NIGHTS, lastUpdate: '2026-03-11 07:12' })
    const rows = p.sections[0]!.rows
    expect(rows.map((r) => r.label)).toContain('最近上报')
    expect(rows.find((r) => r.label === '最近上报')?.value).toBe('2026-03-11 07:12')
    expect(rows.find((r) => r.label === '最近上报')?.selected).toBe(true)
  })

  it('指标趋势逐夜列出且 C 级夜不填 0', () => {
    const p = pack()
    const trend = p.sections[1]!
    expect(trend.rows).toHaveLength(3)
    expect(trend.rows[2]!.value).toContain('无有效数据')
    expect(trend.rows[2]!.value).toContain('数据完整度 C')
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
      cohort: 'PB-2',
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

describe('AC-31 · 复诊材料字段可见可勾选', () => {
  it('默认不全选：身份字段默认不勾选', () => {
    const p = pack()
    const rows = p.sections.flatMap((s) => s.rows)
    expect(rows.every((r) => r.selected)).toBe(false)
    const identity = rows.find((r) => r.label === '身份信息')!
    expect(identity.selected).toBe(false)
    expect(p.defaultSelectedFields).not.toContain('身份信息')
  })

  it('敏感字段（体重 / 饮酒 / 情绪）可见但默认不勾选', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      includeSubjective: true,
      subjective: { weight: '72 kg', alcohol: '每周 2 次', mood: '偶尔焦虑' },
    })
    const section = p.sections.find((s) => s.key === 'subjective')!
    expect(section.title).toContain('默认不勾选')
    expect(section.rows.map((r) => r.label)).toEqual(['体重', '饮酒', '情绪'])
    for (const row of section.rows) {
      expect(row.value.length).toBeGreaterThan(0)
      expect(row.selected).toBe(false)
      expect(p.sensitiveFields).toContain(row.label)
      expect(p.defaultSelectedFields).not.toContain(row.label)
    }
  })

  it('用户逐项勾选后才进入导出', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      includeSubjective: true,
      subjective: { weight: '72 kg' },
      selectedFields: ['体重'],
    })
    const subjective = p.sections.find((s) => s.key === 'subjective')!
    expect(subjective.rows.find((r) => r.label === '体重')!.selected).toBe(true)
    expect(subjective.rows.find((r) => r.label === '情绪')!.selected).toBe(false)
    const exported = JSON.parse(exportVisitPackJson(p)) as {
      sections: Array<{ key: string; rows: Array<{ label: string }> }>
    }
    const rows = exported.sections.flatMap((s) => s.rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.label).toBe('体重')
  })

  it('无明确复诊日时按处方周期估算，确认前不可出站', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: NIGHTS, generatedAt: GENERATED_AT, cohort: 'PB-2' })
    expect(p.revisit.estimated).toBe(true)
    expect(p.revisit.confirmed).toBe(false)
    expect(p.revisit.canPush).toBe(false)
    expect(p.revisit.date).toBe('2026-04-10')
    expect(p.revisit.note).toContain('请先确认复诊日')

    const confirmed = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      revisitConfirmed: true,
    })
    expect(confirmed.revisit.confirmed).toBe(true)
    expect(confirmed.revisit.canPush).toBe(true)
  })

  it('明确复诊日直接可用', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      revisitDate: '2026-03-20',
    })
    expect(p.revisit).toMatchObject({ date: '2026-03-20', estimated: false, confirmed: true, canPush: true })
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
    expect(json.ruleVersion).toBe('v2')
    expect(json.sourceStatement).toBe(DATA_SOURCE_STATEMENT)
    expect(json.aiDisclosure).toBe(AI_DISCLOSURE)
    expect(json.identity).toEqual({ masked: 'u-***56' })
  })

  it('无数据时不出 0 值', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: [], generatedAt: GENERATED_AT, cohort: 'PB-2' })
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

describe('打印版 · 1–2 页且只输出勾选字段（FR-RPT-09 / AC-31）', () => {
  const THIRTY_NIGHTS = Array.from({ length: 30 }, (_, i) =>
    night(`2026-02-${String(i + 1).padStart(2, '0')}`),
  )

  it('30 晚逐夜趋势仍压在 A4 1–2 页内', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: THIRTY_NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      revisitConfirmed: true,
      events: EVENTS,
      questions: ['需要复查压力设置吗'],
    })
    expect(PRINT_LAYOUT.pageHeightMm).toBe(297)
    expect(estimatePrintPages(p)).toBeLessThanOrEqual(2)
    // 全部字段都勾选（含主观记录）也不允许涨到 3 页
    const all = buildVisitPack({
      userId: 'u-123456',
      nights: THIRTY_NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      revisitConfirmed: true,
      events: EVENTS,
      questions: ['需要复查压力设置吗'],
      includeSubjective: true,
      subjective: { weight: '72 kg', alcohol: '每周 2 次', mood: '偶尔焦虑' },
      selectedFields: [
        ...THIRTY_NIGHTS.map((n) => n.nightDate),
        '统计区间',
        '有数据的夜晚数',
        '最近上报',
        '平均使用时长',
        '使用达标情况',
        '设备',
        '身份信息',
        '异常事件',
        '待咨询问题',
        '问题 1',
        '体重',
        '饮酒',
        '情绪',
      ],
    })
    expect(estimatePrintPages(all)).toBeLessThanOrEqual(2)
  })

  it('未勾选的身份、体重、饮酒、情绪不出现在打印 HTML 里', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      includeSubjective: true,
      subjective: { weight: '72 kg', alcohol: '每周 2 次', mood: '偶尔焦虑' },
    })
    for (const hidden of ['身份信息', '体重', '饮酒', '情绪', '72 kg', '每周 2 次', '偶尔焦虑', 'u-***56']) {
      expect(p.html, `打印版泄露未勾选字段：${hidden}`).not.toContain(hidden)
    }
  })

  it('只打印勾选字段：未勾选的板块整块省略，勾选的身份才出现', () => {
    const onlyRange = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      selectedFields: ['统计区间'],
    })
    expect(onlyRange.html).toContain('统计区间')
    expect(onlyRange.html).not.toContain('指标趋势')
    expect(onlyRange.html).not.toContain('异常事件')
    // 勾选字段数 = 打印行数 = 勾选框数
    expect((onlyRange.html.match(/type="checkbox"/g) ?? [])).toHaveLength(1)

    const withIdentity = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      selectedFields: ['身份信息'],
    })
    expect(withIdentity.html).toContain('身份信息')
    expect(withIdentity.html).toContain('u-***56')
  })

  it('打印固定页脚：单字段 PDF 也有样本数、最近上报与计算方式版本', () => {
    const single = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-2',
      lastUpdate: '2026-03-11 07:12',
      selectedFields: ['统计区间'],
    })
    expect(single.printFooter.samples).toBe('2 晚')
    expect(single.printFooter.lastUpdate).toBe('2026-03-11 07:12')
    expect(single.html).toContain('class="page-footer"')
    expect(single.html).toContain('样本数 2 晚')
    expect(single.html).toContain('最近上报 2026-03-11 07:12')
    expect(single.html).toContain(`计算方式版本 ${single.ruleVersion}`)
    // 固定页脚：position: fixed 让每页都重复出现
    expect(single.html).toContain('position: fixed')
    // 未提供最近上报时也要明确写出来，不能省略整段
    const noUpload = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      selectedFields: ['统计区间'],
    })
    expect(noUpload.html).toContain('最近上报 未上报')
  })

  it('打印版不输出「回首页」链接', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: NIGHTS, generatedAt: GENERATED_AT })
    expect(p.html).not.toContain('回首页')
    expect(p.html).not.toContain('<a ')
  })
})

describe('预览接口返回校验（PG-15 5xx 不崩整页）', () => {
  const okBody = {
    pack: { sections: [], defaultSelectedFields: [], revisit: { date: null } },
    selectedCount: 0,
    canExport: false,
  }

  it('5xx 或非 JSON 抛错，交给页面展示重试出口', () => {
    expect(() => parseVisitPackPreview(500, { error: 'boom' })).toThrow()
    expect(() => parseVisitPackPreview(502, null)).toThrow()
  })

  it('缺 pack.sections 时抛错，而不是让渲染读 undefined', () => {
    expect(() => parseVisitPackPreview(200, { pack: null })).toThrow()
    expect(() => parseVisitPackPreview(200, { pack: {} })).toThrow()
  })

  it('200 正常返回时给出预览状态', () => {
    const state = parseVisitPackPreview(200, okBody)
    expect(state.pack.sections).toEqual([])
    expect(state.selectedCount).toBe(0)
    expect(state.canExport).toBe(false)
  })
})

describe('就诊材料 · PB-3 分支（PB-3-未就诊文案 §4）', () => {
  it('标题、板块与字段用「就诊」口径，全文不出现「复诊」', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-3',
      events: EVENTS,
      questions: ['需要做睡眠监测吗'],
    })
    expect(p.title).toBe('就诊材料')
    expect(p.copy.pageTitle).toBe('就诊材料')
    expect(p.copy.dateLabel).toBe('计划就诊日期（可选）')
    expect(p.copy.timeRangeLabel).toBe('记录范围')
    expect(p.copy.lastUploadLabel).toBe('最近上传')
    expect(p.sections.map((s) => s.title)).toEqual(['使用概况', '指标趋势', '异常事件', '想问医生的问题'])
    expect(p.html).toContain('就诊材料')
    expect(p.html).not.toContain('复诊')
    expect(p.html).toContain('示例数据，待审核')
  })

  it('不强制复诊日：未确认也允许导出，日期行可留空', () => {
    const p = buildVisitPack({ userId: 'u-123456', nights: NIGHTS, generatedAt: GENERATED_AT, cohort: 'PB-3' })
    expect(p.revisit.estimated).toBe(true)
    expect(p.revisit.confirmed).toBe(false)
    expect(p.revisit.canPush).toBe(true)
    expect(p.revisit.note).toContain('日期可稍后确认')

    const empty = buildVisitPack({ userId: 'u-123456', nights: [], generatedAt: GENERATED_AT, cohort: 'PB-3' })
    expect(empty.revisit.date).toBeNull()
    expect(empty.revisit.canPush).toBe(true)
    expect(empty.html).not.toContain('计划就诊日期')
  })

  it('明确计划就诊日期直接可用', () => {
    const p = buildVisitPack({
      userId: 'u-123456',
      nights: NIGHTS,
      generatedAt: GENERATED_AT,
      cohort: 'PB-3',
      revisitDate: '2026-03-20',
    })
    expect(p.revisit).toMatchObject({ date: '2026-03-20', estimated: false, confirmed: true, canPush: true })
    expect(p.revisit.note).toContain('计划就诊日期')
  })
})
