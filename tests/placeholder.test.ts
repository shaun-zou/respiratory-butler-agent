import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { E1_GATES } from '@/lib/acceptance/e1-intent'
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
  placeholderStatus,
  renderValue,
  simulatedLedgerItems,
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
      expect(['confirmed', 'simulated', 'pending']).toContain(item.status)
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

  it('其余 8 项为 simulated（仿真口径确认，不是 confirmed）', () => {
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
      const item = ledgerItem(key)
      expect(item?.status, key).toBe('simulated')
      expect(item?.source).toContain('仿真口径确认')
    }
  })

  it('visit_pack_layout 备注：版式已定，页数待门诊验证', () => {
    const item = ledgerItem('visit_pack_layout')
    expect(item?.status).toBe('simulated')
    expect(item?.source).toContain('版式已定')
    expect(item?.source).toContain('页数待门诊验证')
  })

  it('三态计数：confirmed 5 / simulated 8 / pending 0', () => {
    const counts = ledgerCounts()
    expect(counts).toEqual({ total: 13, confirmed: 5, simulated: 8, pending: 0 })
    expect(counts.simulated).toBe(simulatedLedgerItems().length)
    expect(counts.pending).toBe(pendingLedgerItems().length)
    expect(pendingLedgerItems()).toEqual([])
  })

  it('simulated 仍算占位：is_placeholder 不伪装成真实值', () => {
    expect(isPlaceholderActive()).toBe(true)
    const view = placeholderStatus()
    expect(view.status).toBe('simulated')
    expect(view.simulated).toBe(8)
    expect(view.pending).toBe(0)
    expect(view.unresolvedKeys.length).toBe(8)
  })

  it('demo/仿真门禁：simulated 放行，pending=0 即通过', () => {
    const gate = placeholderGate({ production: false })
    expect(gate.pending).toEqual([])
    expect(gate.passed).toBe(true)
    expect(gate.problems).toEqual([])
  })

  it('生产门禁：simulated 8 项视为失败并明确阻塞项', () => {
    const gate = placeholderGate({ production: true })
    expect(gate.passed).toBe(false)
    expect(gate.blocking).toHaveLength(8)
    expect(gate.blocking.every((i) => i.status === 'simulated')).toBe(true)
  })
})

describe('评测集规模口径一致（台账 ↔ E1/E2 实际条数）', () => {
  it('eval_set_size 如实写 E1 计划/当前与 E2 实际条数', () => {
    const item = ledgerItem('eval_set_size')
    expect(E1_GATES.total).toBe(200)
    expect(E2_GATES.total).toBe(246)
    expect(item?.currentValue).toBe(`计划 E1 1200 / 当前 ${E1_GATES.total}；E2 ${E2_GATES.total}（已冻结）`)
    expect(item?.status).toBe('simulated')
    expect(item?.source).toContain('当前可执行 200')
    expect(item?.source).toContain('E2 246 已冻结')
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
