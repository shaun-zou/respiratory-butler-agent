/**
 * AC-33 · 首次打开分流与 cohort 持久化（PRD 6 条通过标准）。
 *
 * 与 AC-32 并列，不改 AC-32 的 6 条标准与既有断言。
 */

import { describe, expect, it } from 'vitest'
import { checkAc33, runAcceptanceGates, runFirstRunGates } from '@/lib/acceptance/gates-extra'

describe('AC-33 · 首次打开分流与 cohort 持久化', () => {
  it('门禁内可执行，6 条标准全部通过', () => {
    const results = runFirstRunGates()
    expect(results.map((r) => r.id)).toEqual(['AC-33'])
    expect(results.filter((r) => r.status !== 'pass')).toEqual([])
    expect(results[0]!.detail).toContain('6/6')
  })

  it('结论逐项覆盖三态门、选择、持久化、绑定与参数覆盖', () => {
    const gate = checkAc33()
    expect(gate.status).toBe('pass')
    expect(gate.detail).toContain('三态门')
    expect(gate.detail).toContain('/setup')
    expect(gate.detail).toContain('PB-3')
    expect(gate.detail).toContain('不重复询问')
    expect(gate.detail).toContain('已绑定')
    expect(gate.detail).toContain('?cohort=PB-3')
  })

  it('汇总门禁同时包含 AC-32 与 AC-33，且均通过', async () => {
    const report = await runAcceptanceGates()
    expect(report.results.find((r) => r.id === 'AC-32')?.status).toBe('pass')
    expect(report.results.find((r) => r.id === 'AC-33')?.status).toBe('pass')
  }, 30_000)
})
