/**
 * AC-32 · PB-3 无设备最小支持门禁（EX-01 / EX-02 / AR-24）。
 *
 * 与既有 AC-29/30/31 并列，纳入 `npm run acceptance` 的 M1 门禁集合；
 * 不改既有 AC-30/31 的断言与执行顺序。
 */

import { describe, expect, it } from 'vitest'
import { checkAc32, runAcceptanceGates, runPb3Gates } from '@/lib/acceptance/gates-extra'

describe('AC-32 · PB-3 无设备最小支持', () => {
  it('门禁内可执行且通过', () => {
    const results = runPb3Gates()
    expect(results.map((r) => r.id)).toEqual(['AC-32'])
    expect(results.filter((r) => r.status !== 'pass')).toEqual([])
  })

  it('结论覆盖首页两态、流失跳过与 AR-24 出口', () => {
    const gate = checkAc32()
    expect(gate.status).toBe('pass')
    expect(gate.detail).toContain('未绑定')
    expect(gate.detail).toContain('流失')
    expect(gate.detail).toContain('后续版本')
    expect(gate.detail).toContain('三条就诊问题')
  })

  it('汇总门禁包含 AC-32', async () => {
    const report = await runAcceptanceGates()
    const ac32 = report.results.find((r) => r.id === 'AC-32')
    expect(ac32?.status).toBe('pass')
  }, 30_000)
})
