import { describe, expect, it } from 'vitest'
import { runDbGates, runM1Gates } from '@/lib/acceptance/gates-extra'

describe('第八阶段 · M1 新增门禁（AC-29/30/31）', () => {
  it('AC-30 与 AC-31 在门禁内可执行且通过', () => {
    const results = runM1Gates()
    expect(results.map((r) => r.id)).toEqual(['AC-30', 'AC-31'])
    expect(results.filter((r) => r.status !== 'pass')).toEqual([])
  })

  it('AC-29 走真实落库：草稿待确认，确认后才提交', async () => {
    const results = await runDbGates()
    expect(results).toHaveLength(1)
    expect(results[0]!.id).toBe('AC-29')
    expect(results[0]!.status).toBe('pass')
    expect(results[0]!.detail).toContain('待确认')
  }, 30_000)
})
