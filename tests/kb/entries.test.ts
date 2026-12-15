import { describe, expect, it } from 'vitest'
import {
  SEED_ENTRIES,
  isContraindicated,
  isRecallable,
  isUsable,
  searchKb,
  type KbEntry,
} from '@/lib/kb/entries'

const NOW = new Date('2026-06-15T00:00:00Z')

function entry(over: Partial<KbEntry> = {}): KbEntry {
  return { ...SEED_ENTRIES[0]!, ...over }
}

describe('isRecallable · 过期条目自动不召回', () => {
  it('已发布且未到期可召回', () => {
    expect(isRecallable(entry({ reviewDueDate: '2026-12-31' }), NOW)).toBe(true)
  })

  it('已过期不召回', () => {
    expect(isRecallable(entry({ reviewDueDate: '2026-06-14' }), NOW)).toBe(false)
  })

  it('到期日当天仍可召回', () => {
    expect(isRecallable(entry({ reviewDueDate: '2026-06-15' }), NOW)).toBe(true)
  })

  it('非 published 状态一律不召回', () => {
    for (const status of ['draft', 'in_review', 'expired', 'withdrawn'] as const) {
      expect(isRecallable(entry({ status }), NOW)).toBe(false)
    }
  })

  it('到期日无法解析时不召回（宁缺勿滥）', () => {
    expect(isRecallable(entry({ reviewDueDate: 'bad-date' }), NOW)).toBe(false)
  })
})

describe('isUsable · 生效日', () => {
  it('生效日未到不可用', () => {
    expect(isUsable(entry({ effectiveDate: '2026-07-01' }), NOW)).toBe(false)
  })

  it('生效日已过且未到期可用', () => {
    expect(isUsable(entry({ effectiveDate: '2026-01-01', reviewDueDate: '2026-12-31' }), NOW)).toBe(true)
  })
})

describe('isContraindicated · 禁忌过滤', () => {
  it('命中禁忌返回 true', () => {
    const e = entry({ contraindicated: ['孕期'] })
    expect(isContraindicated(e, ['孕期'])).toBe(true)
  })

  it('未命中返回 false', () => {
    const e = entry({ contraindicated: ['孕期'] })
    expect(isContraindicated(e, ['老人'])).toBe(false)
  })

  it('空上下文不命中', () => {
    expect(isContraindicated(entry({ contraindicated: ['孕期'] }), [])).toBe(false)
  })
})

describe('searchKb · 检索', () => {
  it('命中标题词', () => {
    const hits = searchKb(SEED_ENTRIES, 'AHI', { now: NOW })
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0]!.entry.kbId).toBe('KB-0201')
  })

  it('命中正文词', () => {
    const hits = searchKb(SEED_ENTRIES, '漏气', { now: NOW })
    expect(hits.some((h) => h.entry.kbId === 'KB-0202')).toBe(true)
  })

  it('无命中返回空数组', () => {
    expect(searchKb(SEED_ENTRIES, '妊娠期糖尿病', { now: NOW })).toEqual([])
  })

  it('空查询返回空', () => {
    expect(searchKb(SEED_ENTRIES, '   ', { now: NOW })).toEqual([])
  })

  it('过期条目不召回', () => {
    const expired = [entry({ kbId: 'KB-9999', title: 'AHI 说明', reviewDueDate: '2020-01-01' })]
    expect(searchKb(expired, 'AHI', { now: NOW })).toEqual([])
  })

  it('未发布条目不召回', () => {
    const draft = [entry({ kbId: 'KB-9999', title: 'AHI 说明', status: 'draft' })]
    expect(searchKb(draft, 'AHI', { now: NOW })).toEqual([])
  })

  it('按机型过滤：带机型限制的条目（SRC-1）在不匹配机型时不召回', () => {
    const hits = searchKb(SEED_ENTRIES, '面罩', { now: NOW, model: 'SIM-100' })
    expect(hits.some((h) => h.entry.kbId === 'KB-0101')).toBe(true)

    const wrong = searchKb(SEED_ENTRIES, '面罩', { now: NOW, model: 'OTHER-900' })
    // SRC-1 条目带机型限制，不匹配的机型下一律不召回
    expect(wrong.some((h) => h.entry.sourceLevel === 'SRC-1')).toBe(false)
    expect(wrong.some((h) => h.entry.kbId === 'KB-0101')).toBe(false)
  })

  it('无机型限制的条目（SRC-2/SRC-4）不被机型过滤', () => {
    const hits = searchKb(SEED_ENTRIES, 'AHI', { now: NOW, model: 'OTHER-900' })
    expect(hits.some((h) => h.entry.kbId === 'KB-0201')).toBe(true)
  })

  it('禁忌命中不召回', () => {
    const blocked = [entry({ kbId: 'KB-9999', title: 'AHI 说明', contraindicated: ['孕期'] })]
    expect(searchKb(blocked, 'AHI', { now: NOW, contextTags: ['孕期'] })).toEqual([])
  })

  it('低于召回门槛不返回', () => {
    const hits = searchKb(SEED_ENTRIES, 'AHI 漏气 面罩 湿化 参数 诊断', { now: NOW, minScore: 0.9 })
    expect(hits).toEqual([])
  })

  it('按分数降序、kbId 稳定排序', () => {
    const hits = searchKb(SEED_ENTRIES, '漏气', { now: NOW })
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i - 1]!.score).toBeGreaterThanOrEqual(hits[i]!.score)
    }
  })

  it('limit 生效', () => {
    const hits = searchKb(SEED_ENTRIES, '漏气', { now: NOW, limit: 1 })
    expect(hits).toHaveLength(1)
  })

  it('相同分数按 kbId 升序（结果可复现）', () => {
    const a = entry({ kbId: 'KB-0002', title: '测试条目' })
    const b = entry({ kbId: 'KB-0001', title: '测试条目' })
    const hits = searchKb([a, b], '测试', { now: NOW })
    expect(hits.map((h) => h.entry.kbId)).toEqual(['KB-0001', 'KB-0002'])
  })
})

describe('SEED_ENTRIES · 首批条目', () => {
  it('只含 SRC-1 / SRC-2 / SRC-4', () => {
    const levels = new Set(SEED_ENTRIES.map((e) => e.sourceLevel))
    expect([...levels].sort()).toEqual(['SRC-1', 'SRC-2', 'SRC-4'])
  })

  it('kbId 唯一', () => {
    expect(new Set(SEED_ENTRIES.map((e) => e.kbId)).size).toBe(SEED_ENTRIES.length)
  })

  it('全部已发布且未过期', () => {
    for (const e of SEED_ENTRIES) {
      expect(isUsable(e, NOW)).toBe(true)
    }
  })

  it('每条都有来源标识', () => {
    for (const e of SEED_ENTRIES) {
      expect(e.source.length).toBeGreaterThan(0)
    }
  })
})
