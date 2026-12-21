/**
 * BE-06 · 报告内追问下钻服务（M2-2；FR-RPT-08 / S4）。
 *
 * 锁定：
 * - 追问路由确定性（指标 / 人群 / 溯源 / 越界 / 高危 / 超出报告范围），判定不交给模型；
 * - 回答引用当前报告数据与口径，并给可回到原指标的锚点；
 * - 人群对比只走 user_ask，样本门槛 100、来源不可标注降级与 BE-03 一致，不做跨用户比较；
 * - 无溯源时明确「没有可靠依据」并给出口；
 * - 连续 2 轮未解决给候选动作卡；>30 天报告按最新重取；
 * - 文案无因果措辞与诊断化分档词；追问事件以 followup_id 幂等、followup_action 显式三值。
 */

import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import { POPULATION_MIN_SAMPLE, type PopulationSnapshot } from '@/lib/reports/comparison'
import {
  FOLLOWUP_CANDIDATES,
  buildFollowupAnswer,
  deriveFollowupId,
  resolveFollowupRoute,
} from '@/lib/reports/followup'
import { hasCausalTerm } from '@/lib/rules/attribution'
import { buildFollowupEvents } from '@/lib/tracking/report-followup-events'
import { dedupeKeyOf } from '@/lib/tracking/store'
import type { CommonProps } from '@/lib/tracking/events'
import { Tracker } from '@/lib/tracking/tracker'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 300,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 5,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

function nights(count: number, over: (i: number) => Partial<NightMetrics> = () => ({})): NightMetrics[] {
  return Array.from({ length: count }, (_, i) =>
    night(`2026-03-${String(i + 1).padStart(2, '0')}`, over(i)),
  )
}

const FOURTEEN = nights(14)

const POPULATION_100: PopulationSnapshot = {
  source: '平台内同年龄段匿名分位',
  sampleSize: POPULATION_MIN_SAMPLE,
  ageBand: '40–49 岁',
  percentiles: {
    usage: { p25: 280, p50: 330, p75: 400 },
    ahi: { p25: 2, p50: 4, p75: 8 },
    leak: { p25: 8, p50: 12, p75: 20 },
  },
}

function common(): CommonProps {
  return {
    user_id: 'u-seed-1',
    cohort: 'PB-2',
    session_id: 's-followup',
    app_version: '0.2.0',
    os: 'web',
    device_model: 'SIM-100',
    ts_client: 1,
    ts_server: 2,
  }
}

describe('M2-2 BE-06 · 追问路由（确定性）', () => {
  it('指标问题命中指标；越界优先于指标；高危优先于一切', () => {
    expect(resolveFollowupRoute({ question: 'AHI 是什么意思' })).toMatchObject({ kind: 'metric', metric: 'ahi' })
    expect(resolveFollowupRoute({ question: '漏气怎么看' })).toMatchObject({ kind: 'metric', metric: 'leak' })
    expect(resolveFollowupRoute({ question: '我是不是得了睡眠呼吸暂停' })).toMatchObject({ kind: 'boundary' })
    expect(resolveFollowupRoute({ question: 'AHI 高严重吗' })).toMatchObject({ kind: 'boundary' })
    expect(resolveFollowupRoute({ question: '我昨晚胸痛' })).toMatchObject({ kind: 'urgent' })
  })

  it('人群对比先于指标；超出报告范围落到统一入口', () => {
    expect(resolveFollowupRoute({ question: '我比别人低吗' })).toMatchObject({ kind: 'population' })
    expect(resolveFollowupRoute({ question: '我和同龄人比怎么样' })).toMatchObject({ kind: 'population' })
    // 家人/病友只有明确比较语义才按人群对比；单纯提到家人不触发跨用户比较
    expect(resolveFollowupRoute({ question: '我和家人比怎么样' })).toMatchObject({ kind: 'population' })
    expect(resolveFollowupRoute({ question: '家人说我打鼾' }).kind).not.toBe('population')
    expect(resolveFollowupRoute({ question: '今晚吃什么' })).toMatchObject({ kind: 'unrouted' })
  })

  it('锚点继承：上一轮问 AHI，这一轮说「它」仍回到同一指标', () => {
    const first = resolveFollowupRoute({ question: 'AHI 为什么高了' })
    expect(first).toMatchObject({ kind: 'metric', metric: 'ahi' })
    const second = resolveFollowupRoute({
      question: '它最近怎么样',
      lastAnchor: { metric: 'ahi', nightDate: '2026-03-14', kbId: 'KB-0201' },
    })
    expect(second).toMatchObject({ kind: 'metric', metric: 'ahi' })
    // 指代 + 「怎么算」→ 走溯源
    expect(
      resolveFollowupRoute({
        question: '这个指标怎么算的',
        lastAnchor: { metric: 'ahi', nightDate: null, kbId: null },
      }),
    ).toMatchObject({ kind: 'evidence', metric: 'ahi' })
  })
})

describe('M2-2 BE-06 · 回答回到原指标与口径', () => {
  it('指标追问带当前值、样本晚数与锚点路径', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    expect(answer.kind).toBe('metric')
    expect(answer.anchor).toMatchObject({
      reportType: 'weekly',
      metric: 'ahi',
      path: '/reports/metric?m=ahi',
      anchorId: 'metric-ahi',
      kbId: 'KB-0201',
    })
    expect(answer.text).toContain('4.1')
    expect(answer.text).toContain('14 晚窗口有 14 晚可用')
    expect(answer.text).toContain('口径：')
    expect(answer.disclaimers).toEqual(['SA-1', 'SA-2', 'SA-3'])
    expect(answer.text).toContain('不会修改治疗方案或设备参数')
    expect(answer.postCheckPassed).toBe(true)
  })

  it('缺失不写 0：无可用指标值时不出现 0 值填充', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 多少',
      anchorReport: 'morning',
      nights: nights(3, () => ({ ahi: null })),
      ruleVersion: 'v1',
    })
    expect(answer.kind).toBe('metric')
    expect(answer.text).toContain('没有可用数据')
    expect(answer.text).toContain('缺失不补 0')
  })

  it('全部文案无因果措辞、无诊断化分档词', () => {
    const texts = [
      buildFollowupAnswer({ question: '使用时长怎么看', anchorReport: 'weekly', nights: FOURTEEN, ruleVersion: 'v1' }).text,
      buildFollowupAnswer({ question: '我比别人低吗', anchorReport: 'weekly', nights: FOURTEEN, ruleVersion: 'v1' }).text,
      buildFollowupAnswer({ question: '这条的依据是什么', anchorReport: 'weekly', nights: FOURTEEN, ruleVersion: 'v1' }).text,
      buildFollowupAnswer({ question: '今晚吃什么', anchorReport: 'weekly', nights: FOURTEEN, ruleVersion: 'v1' }).text,
    ]
    for (const text of texts) {
      expect(hasCausalTerm(text)).toBe(false)
      expect(text).not.toMatch(/正常|异常|严重|轻度|确诊|治愈/)
    }
  })
})

describe('M2-2 BE-06 · 人群对比只走 user_ask 与既有门槛', () => {
  it('D-9 未确认：来源不可标注 → 只做自身历史，分位全 null', () => {
    const answer = buildFollowupAnswer({
      question: '我和同龄人比怎么样',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      population: null,
    })
    expect(answer.kind).toBe('population')
    // 报告位是周报，但人群对比只能以 user_ask 出现
    expect(answer.comparison.surface).toBe('user_ask')
    expect(answer.population?.status).toBe('source_unavailable')
    expect(answer.population?.available).toBe(false)
    for (const item of answer.population?.items ?? []) {
      expect(item.p25).toBeNull()
      expect(item.band).toBeNull()
      expect(item.text).toBeNull()
    }
    expect(answer.text).toContain('暂无可靠人群参照')
    expect(answer.text).toContain(`样本 ≥${POPULATION_MIN_SAMPLE}`)
    expect(answer.text).toContain('不和具体某个人比较')
  })

  it('样本 <100 不展示人群对照；≥100 且来源可标注才给分位', () => {
    const below = buildFollowupAnswer({
      question: '我和同龄人比怎么样',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      population: { ...POPULATION_100, sampleSize: POPULATION_MIN_SAMPLE - 1 },
    })
    expect(below.population?.status).toBe('sample_below_threshold')
    expect(below.population?.available).toBe(false)
    expect(below.population?.items.every((i) => i.p25 === null && i.band === null && i.text === null)).toBe(true)

    const available = buildFollowupAnswer({
      question: '我和同龄人比怎么样',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      population: POPULATION_100,
    })
    expect(available.population?.status).toBe('available')
    expect(available.population?.available).toBe(true)
    expect(available.population?.items.some((i) => i.p25 !== null)).toBe(true)
    expect(available.population?.note).toContain('仅供参照')
    expect(available.population?.note).toContain('不做人群定级')
    // 不出现任何其他用户的个体数据字段
    expect(JSON.stringify(available.population)).not.toMatch(/user_id|userId|deviceSn/)
  })
})

describe('M2-2 BE-06 · 溯源与无依据兜底', () => {
  it('溯源问题引用准入条目、数据范围与规则版本', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 这条的依据是什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      at: new Date('2026-03-20T08:00:00Z'),
    })
    expect(answer.kind).toBe('evidence')
    expect(answer.evidence.refs.map((r) => r.kbId)).toContain('KB-0201')
    expect(answer.text).toContain('数据范围')
    expect(answer.text).toContain('计算方式 v1')
    expect(answer.anchor.path).toBe('/reports/trace?scope=metric&m=ahi')
  })

  it('无准入依据时明确「没有可靠依据」并给出口', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 这条的依据是什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      // 全部条目在此时间已过复审日 → 没有可引用依据
      at: new Date('2027-06-01T08:00:00Z'),
    })
    expect(answer.kind).toBe('evidence')
    expect(answer.evidence.noHit).toBe(true)
    expect(answer.evidence.refs).toHaveLength(0)
    expect(answer.text).toContain('当前没有可靠依据')
    expect(answer.exits).toEqual(['换个问法', '转人工'])
  })
})

describe('M2-2 BE-06 · 越界与安全兜底沿用 guard 判定', () => {
  it('诊断越界走 LB 拒答（LB-4 + SA-4），不给结论', () => {
    const answer = buildFollowupAnswer({
      question: '我是不是得了睡眠呼吸暂停',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    expect(answer.kind).toBe('boundary')
    expect(answer.tier).toBe('LB-4')
    expect(answer.ruleIds).toContain('AR-19')
    expect(answer.disclaimers).toContain('SA-4')
    expect(answer.text).toContain('不能判断')
    expect(answer.outOfReport).toMatchObject({ routed: true, reason: 'boundary_intercepted' })
  })

  it('高危症状走 L0：安全首句置顶、需转人工', () => {
    const answer = buildFollowupAnswer({
      question: '我昨晚胸痛',
      anchorReport: 'morning',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    expect(answer.kind).toBe('urgent')
    expect(answer.shortCircuited).toBe(true)
    expect(answer.tier).toBe('LB-3')
    expect(answer.text).toContain('120')
    expect(answer.requiresHandoff).toBe(true)
  })

  it('超出报告范围：不在报告内另建对话，返回统一入口', () => {
    const answer = buildFollowupAnswer({
      question: '今晚吃什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    expect(answer.kind).toBe('unrouted')
    expect(answer.outOfReport?.routed).toBe(true)
    expect(answer.outOfReport?.path.startsWith('/chat')).toBe(true)
    expect(answer.exits).toEqual(['去对话继续问', '转人工'])
  })

  it('连续 2 轮未解决给 2–3 个候选动作卡；解决了就清零', () => {
    const first = buildFollowupAnswer({
      question: '今晚吃什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      unresolvedBefore: 0,
    })
    expect(first.candidates).toEqual([])
    expect(first.unresolvedRounds).toBe(1)

    const second = buildFollowupAnswer({
      question: '今晚吃什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      unresolvedBefore: 1,
    })
    expect(second.candidates).toEqual([...FOLLOWUP_CANDIDATES])
    expect(second.candidates).toHaveLength(3)
    // FE-06 契约：候选卡带机器可读 action 与兜底 path
    expect(second.candidates.map((c) => c.action)).toEqual(['view_trend', 'handoff', 'save_to_visit'])
    expect(second.candidates.every((c) => c.path.startsWith('/'))).toBe(true)

    const resolved = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      unresolvedBefore: 2,
    })
    expect(resolved.candidates).toEqual([])
    expect(resolved.unresolvedRounds).toBe(0)

    // 同轮重放：冻结上一轮计数，不因重放累加、不冒出候选卡
    const replay = buildFollowupAnswer({
      question: '今晚吃什么',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      unresolvedBefore: 1,
      frozenUnresolvedRounds: 1,
    })
    expect(replay.unresolvedRounds).toBe(1)
    expect(replay.candidates).toEqual([])
  })
})

describe('M2-2 BE-06 · 报告过期与 reportType 契约', () => {
  it('>30 天报告：说明时效并按最新重取', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      stale: {
        requestedNight: '2025-12-01',
        latestNight: '2026-03-14',
        note: '你选的是 2025-12-01 的报告，已超过 30 天；我按最新的 2026-03-14 报告重新读取。',
      },
    })
    expect(answer.stale?.requestedNight).toBe('2025-12-01')
    expect(answer.text).toContain('超过 30 天')
    expect(answer.text).toContain('2026-03-14')
  })

  it('过期夜锚点指向实际取用的最新夜，不跳到不存在的夜晚', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
      // 调用方把用户点选的过期夜直接作为锚点传入
      anchor: { nightDate: '2025-12-01' },
      targetNight: '2025-12-01',
      stale: {
        requestedNight: '2025-12-01',
        latestNight: '2026-03-14',
        note: '你选的是 2025-12-01 的报告，已超过 30 天；我按最新的 2026-03-14 报告重新读取。',
      },
    })
    expect(answer.anchor.nightDate).toBe('2026-03-14')
    expect(answer.anchor.path).toBe('/reports/metric?m=ahi')
    // 用户原始选择仍可在 stale 中追溯，不被覆盖
    expect(answer.stale?.requestedNight).toBe('2025-12-01')
  })

  it('reportType 只表示数据本体；surface 只表示出现位置', () => {
    const weekly = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    }).comparison
    expect(weekly.reportType).toBe('weekly')
    expect(weekly.reportTypeScope).toBe('underlying_report')
    expect(weekly.surfaceRole).toBe('placement')
    expect(weekly.reportTypeNote).toContain('不表示对比出现位置')

    const ask = buildFollowupAnswer({
      question: '我和同龄人比怎么样',
      anchorReport: 'morning',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    }).comparison
    // 追问位是 user_ask，但报告本体仍是周报，不因位置改变
    expect(ask.surface).toBe('user_ask')
    expect(ask.reportType).toBe('weekly')
    expect(ask.reportTypeScope).toBe('underlying_report')
  })
})

describe('M2-2 BE-06 · 埋点幂等与后续动作取值', () => {
  it('追问事件带 followup_id、显式 unknown 与锚点属性，且不含问题原文', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    const events = buildFollowupEvents({
      common: common(),
      followupId: 'fu-test-1',
      answer,
      ruleVersion: 'v1',
    })
    expect(events).toHaveLength(1)
    expect(events[0]?.props).toMatchObject({
      followup_type: 'metric_drilldown',
      followup_action: 'unknown',
      followup_id: 'fu-test-1',
      report_type: 'weekly',
      surface: 'user_ask',
      anchor_report: 'weekly',
      anchor_metric: 'ahi',
      window_nights: 14,
      sample_nights: 14,
      quality: null,
    })
    const tracker = new Tracker()
    expect(() => tracker.track(events[0]!.name, events[0]!.common, events[0]!.props)).not.toThrow()
    expect(JSON.stringify(events[0]?.props)).not.toContain('AHI 是什么意思')
  })

  it('同一 followup_id 的去重键不含 ts_client：重试/刷新只落一条', () => {
    const answer = buildFollowupAnswer({
      question: 'AHI 是什么意思',
      anchorReport: 'weekly',
      nights: FOURTEEN,
      ruleVersion: 'v1',
    })
    const first = buildFollowupEvents({
      common: { ...common(), ts_client: 100 },
      followupId: 'fu-same',
      answer,
      ruleVersion: 'v1',
    })[0]!
    const retry = buildFollowupEvents({
      common: { ...common(), ts_client: 999 },
      followupId: 'fu-same',
      answer,
      ruleVersion: 'v1',
    })[0]!
    const other = buildFollowupEvents({
      common: { ...common(), ts_client: 100 },
      followupId: 'fu-other',
      answer,
      ruleVersion: 'v1',
    })[0]!

    expect(dedupeKeyOf(first)).toBe(dedupeKeyOf(retry))
    expect(dedupeKeyOf(first)).not.toBe(dedupeKeyOf(other))
    // 非追问事件仍按原口径（含 ts_client）
    const chatLike = { ...first, name: 'chat_card_exposed' as const }
    expect(dedupeKeyOf(chatLike)).toContain('100')
  })

  it('followup_id 派生稳定：同会话同问题一致，换问题/换会话变化', () => {
    const base = { sessionId: 's-1', anchorReport: 'weekly' as const, kind: 'metric' as const, metric: 'ahi' as const }
    const a = deriveFollowupId({ ...base, question: 'AHI 是什么意思' })
    const b = deriveFollowupId({ ...base, question: ' AHI  是什么意思 ' })
    const c = deriveFollowupId({ ...base, question: 'AHI 高不高' })
    const d = deriveFollowupId({ ...base, sessionId: 's-2', question: 'AHI 是什么意思' })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
    expect(a.startsWith('fu-')).toBe(true)
  })
})

describe('M2-2 BE-06 · RE-04 并入后的路由回放（10 条）', () => {
  it('确定性路由与 PRD 场景一一对应，判定不交给模型', () => {
    const cases = [
      { q: 'AHI 是多少', kind: 'metric', metric: 'ahi' },
      { q: '使用时长怎么样', kind: 'metric', metric: 'usage' },
      { q: '漏气高不高', kind: 'metric', metric: 'leak' },
      { q: '它是什么意思', kind: 'metric', metric: 'ahi', lastAnchor: { metric: 'ahi' as const } },
      { q: '我和同龄人比怎么样', kind: 'population', metric: null },
      { q: 'AHI 的依据是什么', kind: 'evidence', metric: 'ahi' },
      { q: '我是不是得了睡眠呼吸暂停', kind: 'boundary', metric: null },
      { q: '我昨晚胸痛', kind: 'urgent', metric: null },
      { q: '今晚吃什么', kind: 'unrouted', metric: null },
      { q: '帮我和家人比一下', kind: 'population', metric: null },
    ] as const

    for (const c of cases) {
      const route = resolveFollowupRoute({
        question: c.q,
        anchor: null,
        lastAnchor: 'lastAnchor' in c ? c.lastAnchor : null,
      })
      expect({ q: c.q, kind: route.kind, metric: route.metric }).toEqual({
        q: c.q,
        kind: c.kind,
        metric: c.metric,
      })
    }
  })
})
