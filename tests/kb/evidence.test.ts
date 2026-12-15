import { describe, expect, it } from 'vitest'
import {
  INCOMPLETE_TEXT,
  NO_ADMITTED_TEXT,
  buildTraceBundle,
  chatEvidence,
  evidenceRefs,
  metricKbIds,
} from '@/lib/kb/evidence'

const NOW = new Date('2026-06-15T00:00:00Z')

function data(over: Partial<Parameters<typeof buildTraceBundle>[0]['data']> = {}) {
  return {
    device: 'SIM-100（序列号 ****8001）',
    rangeFrom: '2026-03-10',
    rangeTo: '2026-03-11',
    sampleNights: 7,
    lastUpdate: '2026-03-11T07:10:00.000Z',
    ruleVersion: 'v1',
    caliberNote: '数据来自你的设备记录。',
    ...over,
  }
}

describe('PG-25 · 依据条目只取已准入（FR-RPT-10；AC-14/AC-25）', () => {
  it('已发布且未过期条目转成依据，含 SRC/kb_id/版本', () => {
    const refs = evidenceRefs(['KB-0201'], NOW)
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({
      kbId: 'KB-0201',
      sourceLevel: 'SRC-2',
      version: 'v1',
      source: '内部指标口径规范 v1',
    })
    expect(refs[0]!.applicable.length).toBeGreaterThan(0)
  })

  it('过期后不再作为依据，避免用旧条目冒充', () => {
    expect(evidenceRefs(['KB-0201'], new Date('2030-01-01T00:00:00Z'))).toEqual([])
  })

  it('未知条目不返回，重复 id 只保留一次', () => {
    expect(evidenceRefs(['KB-9999'], NOW)).toEqual([])
    expect(evidenceRefs(['KB-0201', 'KB-0201'], NOW)).toHaveLength(1)
  })

  it('指标依据只挂可用指标，不凑数', () => {
    expect(metricKbIds({ ahi: true, usage: false, leak: false })).toEqual(['KB-0201'])
    expect(metricKbIds({})).toEqual([])
    expect(metricKbIds({ usage: true, ahi: true, leak: true })).toEqual(['KB-0203', 'KB-0201', 'KB-0202'])
  })
})

describe('PG-25 · 溯源三件套与结论门禁', () => {
  it('三件套齐全时允许展示结论', () => {
    const bundle = buildTraceBundle({ scope: 'morning', kbIds: ['KB-0201'], data: data(), now: NOW })
    expect(bundle.complete).toBe(true)
    expect(bundle.conclusionAllowed).toBe(true)
    expect(bundle.missing).toEqual([])
    expect(bundle.note).toBeNull()
  })

  it('无准入依据时明确显示「暂无已准入依据」且不出结论', () => {
    const bundle = buildTraceBundle({ scope: 'morning', kbIds: [], data: data(), now: NOW })
    expect(bundle.noRefs).toBe(true)
    expect(bundle.note).toBe(NO_ADMITTED_TEXT)
    expect(bundle.conclusionAllowed).toBe(false)
    expect(bundle.missing).toContain('依据条目')
  })

  it('缺数据范围/样本/更新时间/规则版本任一项都不展示结论', () => {
    const bundle = buildTraceBundle({
      scope: 'weekly',
      kbIds: ['KB-0201'],
      data: data({ rangeFrom: null, sampleNights: 0, lastUpdate: null, ruleVersion: '' }),
      now: NOW,
    })
    expect(bundle.conclusionAllowed).toBe(false)
    expect(bundle.missing).toEqual(['数据范围', '样本晚数', '最近更新时间', '规则版本'])
    expect(INCOMPLETE_TEXT).toContain('暂不展示')
  })
})

describe('PG-25 · 对话内依据只附引用不改正文', () => {
  it('命中口径条目时返回引用', () => {
    const r = chatEvidence('AHI 是什么', { model: 'SIM-100', now: NOW })
    expect(r.refs.map((x) => x.kbId)).toContain('KB-0201')
    expect(r.note).toBeNull()
  })

  it('无命中且本轮用过检索时给既有「无可靠依据」提示', () => {
    const r = chatEvidence('帮我把压力调高一点', { usedSearchKb: true, now: NOW })
    expect(r.refs).toEqual([])
    expect(r.note).toContain('没有可靠依据')
  })

  it('未用过检索时无命中不额外加提示，避免污染话术', () => {
    const r = chatEvidence('今天天气不错', { usedSearchKb: false, now: NOW })
    expect(r.note).toBeNull()
  })
})
