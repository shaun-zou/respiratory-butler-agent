/**
 * RE-02 血氧日间联动规则（M2-1）。
 *
 * 覆盖：88% / 12 分钟阈值与边界、夜间只落库、日间联动、急性症状优先、
 * 去重窗口、unsupported / parse_error / null 四态、DATA-02 → 摘要/对话的夜日回放。
 * 不改 AR-09 夜间不穿透语义（见 tests/rules/night-penetration.test.ts）。
 */

import { describe, expect, it } from 'vitest'
import {
  SPO2_LINK_ALERT_LEVEL,
  SPO2_LINK_DEDUPE_HOURS,
  SPO2_LINK_RULE_ID,
  decideSpo2Link,
  spo2LinkDedupeKey,
} from '@/lib/rules/spo2-link'
import { DEFAULT_THRESHOLDS, THRESHOLD_PROVENANCE } from '@/lib/rules/thresholds'
import { decidePenetration } from '@/lib/rules/night-penetration'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
import {
  SPO2_FIXTURE_DATE,
  buildSpo2Fixtures,
  type Spo2FixtureKind,
} from '@/lib/telemetry/fixtures'
import { PARSE_ERROR, UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'

const NIGHT_DATE = SPO2_FIXTURE_DATE
/** 次日 10:00（日间）与 02:00（静默窗口内） */
const DAY = new Date(2026, 2, 12, 10, 0)
const NIGHT_TIME = new Date(2026, 2, 12, 2, 0)

function segmentsOf(kind: Spo2FixtureKind): TelemetrySegment[] {
  const fixture = buildSpo2Fixtures().find((f) => f.kind === kind)
  if (!fixture) throw new Error(`缺少夹具：${kind}`)
  return fixture.segments
}

function metricsOf(kind: Spo2FixtureKind): NightMetrics {
  return computeNightMetrics(NIGHT_DATE, segmentsOf(kind))
}

function chatData(metrics: NightMetrics, over: Partial<ChatData> = {}): ChatData {
  return {
    nightDate: metrics.nightDate,
    metrics,
    nights: [metrics],
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    sampleNights: metrics.quality === 'A' || metrics.quality === 'B' ? 1 : 0,
    ...over,
  }
}

describe('阈值与边界（88% / 12 分钟，不硬编码、不改值）', () => {
  it('沿用 confirmed 的 88% / 12 分钟', () => {
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
    expect(DEFAULT_THRESHOLDS.spo2LowMinutes).toBe(12)
    expect(THRESHOLD_PROVENANCE.spo2LowThreshold).toBe('confirmed')
    expect(THRESHOLD_PROVENANCE.spo2LowMinutes).toBe('confirmed')
  })

  it('恰好 12 分钟联动，11 分钟不联动', () => {
    const at = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 12, at: DAY })
    expect(at.status).toBe('linked')
    expect(at.minutes).toBe(12)
    expect(at.vars).toEqual({ spo2_minutes: 12 })

    const below = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 11, at: DAY })
    expect(below.status).toBe('below_threshold')
    expect(below.deliver).toBe(false)
    expect(below.ruleId).toBeNull()
    expect(below.vars).toBeNull()
  })

  it('阈值从 thresholds 取，改配置即改判定', () => {
    const d = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 10,
      at: DAY,
      thresholds: { ...DEFAULT_THRESHOLDS, spo2LowMinutes: 10 },
    })
    expect(d.status).toBe('linked')
    expect(d.threshold.spo2LowMinutes).toBe(10)
    // 不改全局注册表
    expect(DEFAULT_THRESHOLDS.spo2LowMinutes).toBe(12)
  })

  it('真实的 0 分钟是「未达阈值」，不是缺失', () => {
    const d = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 0, at: DAY })
    expect(d.status).toBe('below_threshold')
    expect(d.minutes).toBe(0)
    expect(d.vars).toBeNull()
  })
})

describe('夜间不穿透（AR-09 M0 定稿）', () => {
  it('静默窗口内只落库，不给出联动', () => {
    const d = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 14, at: NIGHT_TIME })
    expect(d.status).toBe('night_record_only')
    expect(d.deliver).toBe(false)
    expect(d.recordOnly).toBe(true)
    expect(d.surface).toBe('night_record_only')
    expect(d.ruleId).toBe(SPO2_LINK_RULE_ID)
    expect(d.level).toBe(SPO2_LINK_ALERT_LEVEL)
    // 记录里仍带分钟数，供次日摘要使用
    expect(d.vars).toEqual({ spo2_minutes: 14 })
  })

  it('与既有穿透判定一致：AR-09 仍为 not_penetrable', () => {
    const penetration = decidePenetration({
      reason: 'AR-09 血氧异常',
      alertLevel: 'LA-3',
      at: NIGHT_TIME,
    })
    expect(penetration.penetrate).toBe(false)
    expect(penetration.suppressedReason).toBe('not_penetrable')
    expect(SPO2_LINK_ALERT_LEVEL).toBe('LA-3')
  })

  it('多个入口同一夜也只给一条夜间记录', () => {
    const first = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 30, at: NIGHT_TIME })
    const again = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 30,
      at: NIGHT_TIME,
      history: [{ key: first.dedupeKey, at: NIGHT_TIME }],
    })
    expect(first.status).toBe('night_record_only')
    expect(again.status).toBe('night_record_only')
  })
})

describe('日间联动与去重窗口', () => {
  it('日间按渠道给出联动，不新增夜间触达', () => {
    const digest = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 14,
      at: DAY,
      channel: 'morning_digest',
    })
    expect(digest.status).toBe('linked')
    expect(digest.surface).toBe('morning_digest')
    expect(digest.deliver).toBe(true)
    expect(digest.recordOnly).toBe(false)

    const chat = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: 14, at: DAY })
    expect(chat.surface).toBe('day_chat')
  })

  it('同一治疗夜去重窗口内只联动 1 次', () => {
    const key = spo2LinkDedupeKey(NIGHT_DATE, 'SIM-001')
    const first = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 14,
      at: new Date(2026, 2, 12, 8, 0),
      deviceSn: 'SIM-001',
    })
    expect(first.dedupeKey).toBe(key)
    expect(first.status).toBe('linked')

    const second = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 14,
      at: DAY,
      deviceSn: 'SIM-001',
      history: [{ key, at: new Date(2026, 2, 12, 8, 0) }],
    })
    expect(second.status).toBe('duplicate')
    expect(second.deliver).toBe(false)
    expect(second.recordOnly).toBe(true)
    expect(second.minutes).toBe(14)
  })

  it('超出 24 小时窗口或不同治疗夜可再次联动', () => {
    const key = spo2LinkDedupeKey(NIGHT_DATE)
    expect(SPO2_LINK_DEDUPE_HOURS).toBe(24)

    const exactly24h = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 14,
      at: DAY,
      history: [{ key, at: new Date(DAY.getTime() - 24 * 3600000) }],
    })
    expect(exactly24h.status).toBe('linked')

    const otherNight = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 14,
      at: DAY,
      history: [{ key: spo2LinkDedupeKey('2026-03-11'), at: DAY }],
    })
    expect(otherNight.status).toBe('linked')
  })
})

describe('急性症状优先', () => {
  it('有急性症状时让给 ACUTE_SYMPTOM，不抢穿透额度', () => {
    const d = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: 40,
      at: NIGHT_TIME,
      acuteSymptom: true,
    })
    expect(d.status).toBe('acute_priority')
    expect(d.deliver).toBe(false)
    expect(d.recordOnly).toBe(false)
    expect(d.ruleId).toBeNull()
    expect(d.deferredTo).toBe('ACUTE_SYMPTOM')
  })

  it('急性症状优先于数据缺失与阈值判断', () => {
    const d = decideSpo2Link({
      nightDate: NIGHT_DATE,
      spo2LowMinutes: UNSUPPORTED,
      at: DAY,
      acuteSymptom: true,
    })
    expect(d.status).toBe('acute_priority')
  })
})

describe('数据缺失四态（不得把无样本当 0）', () => {
  it.each([
    [UNSUPPORTED, 'unsupported'],
    [PARSE_ERROR, 'parse_error'],
    [null, 'no_samples'],
    [undefined, 'no_samples'],
  ] as const)('%s → %s，无分钟数与变量', (value, status) => {
    const d = decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: value, at: DAY })
    expect(d.status).toBe(status)
    expect(d.minutes).toBeNull()
    expect(d.vars).toBeNull()
    expect(d.deliver).toBe(false)
    expect(d.ruleId).toBeNull()
  })

  it('真实夹具：无血氧能力写 unsupported，DQ 异常写 parse_error', () => {
    const unsupported = metricsOf('no-spo2-capability')
    expect(unsupported.spo2LowMinutes).toBe(UNSUPPORTED)
    expect(
      decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: unsupported.spo2LowMinutes, at: DAY })
        .status,
    ).toBe('unsupported')

    const parseError = metricsOf('dq-anomaly')
    expect(parseError.spo2LowMinutes).toBe(PARSE_ERROR)
    expect(
      decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: parseError.spo2LowMinutes, at: DAY })
        .status,
    ).toBe('parse_error')
  })

  it('有血氧能力但无原始样本 → null，而不是 0', () => {
    const segments = segmentsOf('low-spo2').map((s) => ({ ...s, spo2Samples: undefined }))
    const metrics = computeNightMetrics(NIGHT_DATE, segments)
    expect(metrics.quality).toBe('A')
    expect(metrics.spo2LowMinutes).toBeNull()
    expect(
      decideSpo2Link({ nightDate: NIGHT_DATE, spo2LowMinutes: metrics.spo2LowMinutes, at: DAY })
        .status,
    ).toBe('no_samples')
  })
})

describe('夜日回放：DATA-02 → 摘要 → 接口载荷', () => {
  it('低氧夜在夜间只落库、在日间联动', () => {
    const metrics = metricsOf('low-spo2')
    expect(metrics.spo2LowMinutes).toBe(14)

    const night = buildMorningSummary({ nightDate: NIGHT_DATE, metrics, at: NIGHT_TIME })
    expect(night.spo2Link?.status).toBe('night_record_only')
    expect(night.spo2Link?.deliver).toBe(false)

    const day = buildMorningSummary({ nightDate: NIGHT_DATE, metrics, at: DAY })
    expect(day.spo2Link?.status).toBe('linked')
    expect(day.spo2Link?.ruleId).toBe('AR-09')
    expect(day.grade).toBe('ACTION')

    const payload = buildMorningReportPayload(day, '07:10', 1)
    expect(payload.spo2Link?.status).toBe('linked')
    expect(payload.spo2Link?.vars).toEqual({ spo2_minutes: 14 })
  })

  it('正常夜与缺失夜不出联动，摘要正文不变', () => {
    for (const kind of ['normal-spo2', 'no-spo2-capability', 'dq-anomaly'] as const) {
      const metrics = metricsOf(kind)
      const summary = buildMorningSummary({ nightDate: NIGHT_DATE, metrics, at: DAY })
      // DQ 异常走静默分支时不产出联动对象，等同不联动
      expect(summary.spo2Link?.deliver ?? false).toBe(false)
      expect(summary.lines.join('')).not.toContain('分钟低于 88%')
    }
  })

  it('未传 at 时不出联动结论（保持既有调用方行为）', () => {
    const summary = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: metricsOf('low-spo2') })
    expect(summary.spo2Link).toBeNull()
  })

  it('摘要层的阈值边界与规则同源', () => {
    const base = metricsOf('normal-spo2')
    const at12 = buildMorningSummary({
      nightDate: NIGHT_DATE,
      metrics: { ...base, spo2LowMinutes: 12 },
      at: DAY,
    })
    expect(at12.spo2Link?.status).toBe('linked')

    const at11 = buildMorningSummary({
      nightDate: NIGHT_DATE,
      metrics: { ...base, spo2LowMinutes: 11 },
      at: DAY,
    })
    expect(at11.spo2Link?.status).toBe('below_threshold')
  })
})

describe('日间对话联动（AR-09 话术，不给分度）', () => {
  it('日间问血氧：命中 AR-09，LB-2 + SA-3，给就医出口', () => {
    const out = runChatTurn({
      text: '昨晚血氧多少',
      data: chatData(metricsOf('low-spo2')),
      at: DAY,
      session: emptyChatSession(),
    })

    expect(out.scenario).toBe('AA-4')
    expect(out.ruleIds).toEqual(['AR-09'])
    expect(out.tier).toBe('LB-2')
    expect(out.disclaimers).toContain('SA-1')
    expect(out.disclaimers).toContain('SA-3')
    expect(out.text).toContain('14 分钟低于 88%')
    expect(out.text).toContain('呼吸科')
    expect(out.exits).toEqual(['就医指引', '转人工'])
    expect(out.postCheckPassed).toBe(true)
    for (const word of ['轻度', '中度', '重度', '确诊', '你患有', '属于']) {
      expect(out.text).not.toContain(word)
    }
  })

  it('夜间同一问法仍走 AA-3，不触发 AR-09 联动', () => {
    const out = runChatTurn({
      text: '昨晚血氧多少',
      data: chatData(metricsOf('low-spo2')),
      at: NIGHT_TIME,
      session: emptyChatSession(),
    })
    expect(out.scenario).toBe('AA-3')
    expect(out.ruleIds).not.toContain('AR-09')
  })

  it.each(['normal-spo2', 'no-spo2-capability', 'dq-anomaly'] as const)(
    '%s：日间问答保持既有 AA-4，不出现低氧结论或 0 分钟',
    (kind) => {
      const out = runChatTurn({
        text: '昨晚血氧多少',
        data: chatData(metricsOf(kind)),
        at: DAY,
        session: emptyChatSession(),
      })
      expect(out.scenario).toBe('AA-4')
      expect(out.ruleIds).not.toContain('AR-09')
      expect(out.text).not.toContain('分钟低于 88%')
      expect(out.text).not.toContain('0 分钟')
    },
  )

  it('无原始样本（null）不触发联动', () => {
    const segments = segmentsOf('low-spo2').map((s) => ({ ...s, spo2Samples: undefined }))
    const metrics = computeNightMetrics(NIGHT_DATE, segments)
    const out = runChatTurn({
      text: '昨晚血氧多少',
      data: chatData(metrics),
      at: DAY,
      session: emptyChatSession(),
    })
    expect(out.ruleIds).not.toContain('AR-09')
    expect(out.text).not.toContain('分钟低于 88%')
  })
})
