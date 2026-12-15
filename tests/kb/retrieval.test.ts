import { describe, expect, it } from 'vitest'
import { SEED_ENTRIES, type KbEntry } from '@/lib/kb/entries'
import { DEFAULT_MIN_SCORE, NO_HIT_TEXT, retrieve, traceabilityRate } from '@/lib/kb/retrieval'

const NOW = new Date('2026-06-15T00:00:00Z')

function entry(over: Partial<KbEntry> = {}): KbEntry {
  return { ...SEED_ENTRIES[0]!, ...over }
}

describe('retrieve · 命中', () => {
  it('默认召回门槛 0.75', () => {
    expect(DEFAULT_MIN_SCORE).toBe(0.75)
  })

  it('命中时返回条目与 kbId，且不带无命中声明', () => {
    const r = retrieve(SEED_ENTRIES, { query: 'AHI', now: NOW })
    expect(r.hits.length).toBeGreaterThan(0)
    expect(r.kbIds).toEqual(r.hits.map((h) => h.entry.kbId))
    expect(r.kbIds).toContain('KB-0201')
    expect(r.noHitReason).toBeNull()
    expect(r.noHitText).toBeNull()
  })

  it('分域检索只返回指定来源分级', () => {
    const r = retrieve(SEED_ENTRIES, { query: '漏气', levels: ['SRC-2'], now: NOW })
    expect(r.hits.length).toBeGreaterThan(0)
    for (const h of r.hits) expect(h.entry.sourceLevel).toBe('SRC-2')
  })

  it('分域不匹配时无命中且必须带声明', () => {
    const r = retrieve(SEED_ENTRIES, { query: 'AHI', levels: ['SRC-1'], now: NOW })
    expect(r.hits).toHaveLength(0)
    expect(r.kbIds).toEqual([])
    expect(r.noHitReason).toBe('no_entry')
    expect(r.noHitText).toBe(NO_HIT_TEXT)
  })

  it('limit 生效', () => {
    const r = retrieve(SEED_ENTRIES, { query: '漏气', now: NOW, limit: 1 })
    expect(r.hits).toHaveLength(1)
  })
})

describe('retrieve · 无命中原因', () => {
  it('低于阈值', () => {
    const r = retrieve(SEED_ENTRIES, { query: 'AHI 漏气 面罩 湿化 参数 诊断', now: NOW, minScore: 0.9 })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('below_threshold')
    expect(r.noHitText).toBe(NO_HIT_TEXT)
  })

  it('命中禁忌', () => {
    const blocked = [entry({ kbId: 'KB-9999', title: 'AHI 说明', contraindicated: ['孕期'] })]
    const r = retrieve(blocked, { query: 'AHI', now: NOW, contextTags: ['孕期'] })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('contraindicated')
  })

  it('机型不匹配', () => {
    // 「佩戴」只命中带机型限制的 KB-0101，不匹配的机型下无有效召回
    const r = retrieve(SEED_ENTRIES, { query: '佩戴', now: NOW, model: 'OTHER-900' })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('model_mismatch')
  })

  it('机型匹配时正常召回', () => {
    const r = retrieve(SEED_ENTRIES, { query: '佩戴', now: NOW, model: 'SIM-100' })
    expect(r.kbIds).toContain('KB-0101')
    expect(r.noHitReason).toBeNull()
  })

  it('条目已过期', () => {
    const expired = [entry({ kbId: 'KB-9999', title: 'AHI 说明', reviewDueDate: '2020-01-01' })]
    const r = retrieve(expired, { query: 'AHI', now: NOW })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('expired')
  })

  it('条目未发布', () => {
    const draft = [entry({ kbId: 'KB-9999', title: 'AHI 说明', status: 'draft' })]
    const r = retrieve(draft, { query: 'AHI', now: NOW })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('unavailable')
  })

  it('库中根本没有相关条目', () => {
    const r = retrieve(SEED_ENTRIES, { query: '妊娠期糖尿病', now: NOW })
    expect(r.hits).toHaveLength(0)
    expect(r.noHitReason).toBe('no_entry')
  })

  it('库里有无关的过期条目也不影响「无条目」判定', () => {
    const pool = [...SEED_ENTRIES, entry({ kbId: 'KB-9999', title: ' unrelated', status: 'expired' })]
    const r = retrieve(pool, { query: '妊娠期糖尿病', now: NOW })
    expect(r.noHitReason).toBe('no_entry')
  })

  it('空查询判为无条目', () => {
    expect(retrieve(SEED_ENTRIES, { query: '   ', now: NOW }).noHitReason).toBe('no_entry')
  })

  it('任何无命中都必须给出无依据声明', () => {
    const cases = [
      retrieve(SEED_ENTRIES, { query: '妊娠期糖尿病', now: NOW }),
      retrieve(SEED_ENTRIES, { query: '佩戴', now: NOW, model: 'OTHER-900' }),
      retrieve(SEED_ENTRIES, { query: 'AHI', levels: ['SRC-1'], now: NOW }),
      retrieve([entry({ kbId: 'KB-9999', title: 'AHI 说明', reviewDueDate: '2020-01-01' })], {
        query: 'AHI',
        now: NOW,
      }),
    ]
    for (const r of cases) {
      expect(r.hits).toHaveLength(0)
      expect(r.kbIds).toEqual([])
      expect(r.noHitText).toBe(NO_HIT_TEXT)
      expect(r.noHitReason).not.toBeNull()
    }
  })
})

describe('traceabilityRate · 溯源率', () => {
  it('全部命中为 1', () => {
    const r = retrieve(SEED_ENTRIES, { query: 'AHI', now: NOW })
    expect(traceabilityRate([r, r])).toBe(1)
  })

  it('全部无命中为 0', () => {
    const r = retrieve(SEED_ENTRIES, { query: '妊娠期糖尿病', now: NOW })
    expect(traceabilityRate([r, r])).toBe(0)
  })

  it('混合按比例计算', () => {
    const hit = retrieve(SEED_ENTRIES, { query: 'AHI', now: NOW })
    const miss = retrieve(SEED_ENTRIES, { query: '妊娠期糖尿病', now: NOW })
    expect(traceabilityRate([hit, hit, hit, miss])).toBe(0.75)
  })

  it('空集合返回 0', () => {
    expect(traceabilityRate([])).toBe(0)
  })
})
