import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { E2_GATES } from '@/lib/acceptance/e2-rules'
import {
  PLACEHOLDER_LEDGER,
  isPlaceholder,
  isPlaceholderActive,
  ledgerCounts,
  ledgerItem,
  pendingLedgerItems,
  placeholder,
  placeholderGate,
  renderValue,
  validateLedger,
  valueOf,
} from '@/lib/placeholder'

function read(path: string): string {
  return readFileSync(path, 'utf8')
}

describe('placeholder · 包装与取值', () => {
  it('占位值带标记', () => {
    const p = placeholder(3, { key: 'wait_hint_minutes', replaceWhen: 'Q-HO-02', owner: '运营' })
    expect(isPlaceholder(p)).toBe(true)
    expect(p.value).toBe(3)
  })

  it('真实值不带标记', () => {
    expect(isPlaceholder(3)).toBe(false)
    expect(isPlaceholder(null)).toBe(false)
    expect(isPlaceholder({ value: 1 })).toBe(false)
  })

  it('valueOf 统一取底层值', () => {
    const p = placeholder(3, { key: 'k', replaceWhen: 'x', owner: 'y' })
    expect(valueOf(p)).toBe(3)
    expect(valueOf(7)).toBe(7)
  })
})

describe('renderValue · 界面展示', () => {
  it('占位值必须带「示例」角标', () => {
    const p = placeholder(3, { key: 'wait_hint_minutes', replaceWhen: 'x', owner: 'y' })
    const r = renderValue(p)
    expect(r.badge).toBe('示例')
    expect(r.placeholderKey).toBe('wait_hint_minutes')
  })

  it('真实值无角标', () => {
    const r = renderValue(5)
    expect(r.badge).toBeNull()
    expect(r.placeholderKey).toBeNull()
  })
})

describe('占位符台账', () => {
  it('共 13 项，与修订稿 §7.3 一致', () => {
    expect(PLACEHOLDER_LEDGER).toHaveLength(13)
  })

  it('key 唯一', () => {
    const keys = PLACEHOLDER_LEDGER.map((i) => i.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('每项都有当前取值、替换条件、来源与责任方', () => {
    for (const item of PLACEHOLDER_LEDGER) {
      expect(item.currentValue.length).toBeGreaterThan(0)
      expect(item.replaceWhen.length).toBeGreaterThan(0)
      expect(item.owner.length).toBeGreaterThan(0)
      expect(item.where.length).toBeGreaterThan(0)
      expect(item.source.length).toBeGreaterThan(0)
      expect(['confirmed', 'pending']).toContain(item.status)
    }
  })

  it('结构自检无问题，门禁在本地可通过', () => {
    expect(validateLedger()).toEqual([])
    expect(placeholderGate({ production: false }).passed).toBe(true)
  })

  it('按 key 可查', () => {
    expect(ledgerItem('wait_hint_minutes')?.currentValue).toBe('3')
    expect(ledgerItem('不存在')).toBeUndefined()
  })

  it('心理援助热线不在台账里（它不展示号码，不是占位值）', () => {
    expect(ledgerItem('hotline')).toBeUndefined()
  })
})

describe('占位符台账 · M0 收口确认项（2026-12-20）', () => {
  const confirmed = [
    ['agent_service_hours', '每日 9:00–21:00'],
    ['wait_hint_minutes', '3'],
    ['reply_sla_hours', '24'],
    ['ticket_retention', '工单 1 年'],
    ['mb4_retention', '≥18 个月'],
  ] as const

  it.each(confirmed)('%s 已确认且取值落地', (key, value) => {
    const item = ledgerItem(key)
    expect(item?.status).toBe('confirmed')
    expect(item?.currentValue).toBe(value)
    expect(item?.source).toContain('2026-12-20 负责人确认')
  })

  it('未确认项保持 pending（算法/评测/门诊类）', () => {
    for (const key of [
      'agent_headcount',
      'agent_capacity_params',
      'intent_confidence_threshold',
      'kb_similarity_threshold',
      'eval_set_size',
      'human_eval_rubric',
      'visit_pack_layout',
      'ac13_ac25_participants',
    ]) {
      expect(ledgerItem(key)?.status, key).toBe('pending')
    }
  })

  it('计数与 pending 列表同源', () => {
    const counts = ledgerCounts()
    expect(counts.total).toBe(13)
    expect(counts.confirmed + counts.pending).toBe(13)
    expect(counts.pending).toBe(pendingLedgerItems().length)
  })

  it('is_placeholder 由台账状态决定，而非硬编码', () => {
    expect(isPlaceholderActive()).toBe(pendingLedgerItems().length > 0)
  })

  it('生产门禁：pending>0 时判定失败', () => {
    const gate = placeholderGate({ production: true })
    expect(gate.passed).toBe(pendingLedgerItems().length === 0)
    if (pendingLedgerItems().length > 0) {
      expect(gate.problems).toEqual([])
      expect(gate.pending.length).toBeGreaterThan(0)
    }
  })
})

describe('评测集规模口径一致（台账 ↔ E2 门禁）', () => {
  it('eval_set_size 写 E2 246，与实际评测集条数一致', () => {
    expect(E2_GATES.total).toBe(246)
    expect(ledgerItem('eval_set_size')?.currentValue).toBe(`E1 1200 / E2 ${E2_GATES.total}`)
  })
})

describe('is_placeholder 埋点不再硬编码 true', () => {
  const ROUTES = ['src/app/api/handoff/route.ts', 'src/app/api/handoff/[id]/route.ts']

  it.each(ROUTES)('%s 按台账状态计算', (file) => {
    const src = read(file)
    expect(src).not.toContain('is_placeholder: true')
    expect(src).toContain('is_placeholder: isPlaceholderActive()')
  })
})
