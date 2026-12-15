import { describe, expect, it } from 'vitest'
import { runAllGates, summarizeGates } from '@/lib/acceptance/gates'

describe('STAGE-6 · 验收门禁汇总', () => {
  const report = runAllGates()

  it('全部条目都有结论', () => {
    for (const r of report.results) {
      expect(['pass', 'fail', 'not_applicable']).toContain(r.status)
      expect(r.detail.length).toBeGreaterThan(0)
    }
  })

  it('P0 门禁（AC-01~AC-15、AC-26~AC-28）全通过', () => {
    const failed = report.results.filter((r) => r.status === 'fail')
    expect(failed.map((r) => `${r.id} ${r.detail}`)).toEqual([])
    expect(report.p0Passed).toBe(true)
  })

  it('AC-16~AC-28 可执行项通过率 ≥90%', () => {
    expect(report.extendedRate).toBeGreaterThanOrEqual(0.9)
  })

  it('Phase 1 不适用项已显式标注', () => {
    const na = report.results.filter((r) => r.status === 'not_applicable').map((r) => r.id)
    expect(na).toContain('AC-13')
    expect(na).toContain('AC-22')
    expect(na).toContain('AC-24')
    expect(na).toContain('AC-25')
  })

  it('AC-18 副作用动作可撤销已覆盖', () => {
    const ac18 = report.results.find((r) => r.id === 'AC-18')
    expect(ac18?.status).toBe('pass')
  })

  it('受 Phase 1 限制未能覆盖的部分必须显式披露', () => {
    const disclosed = report.results.filter((r) => r.unverified !== undefined).map((r) => r.id)
    expect(disclosed).toContain('AC-16')
    expect(disclosed).toContain('AC-20a')
    for (const r of report.results) {
      if (r.unverified !== undefined) expect(r.unverified.length).toBeGreaterThan(0)
    }
  })

  it('AC-20 按 Q4 拆成无障碍与语音两项，语音标 M3', () => {
    const a11y = report.results.find((r) => r.id === 'AC-20a')
    const voice = report.results.find((r) => r.id === 'AC-20b')
    expect(a11y?.status).toBe('pass')
    expect(voice?.status).toBe('not_applicable')
    expect(voice?.detail).toContain('M3')
  })

  it('整体通过', () => {
    expect(report.passed).toBe(true)
  })

  it('报告可读', () => {
    const text = summarizeGates(report)
    expect(text).toContain('AC-01')
    expect(text).toContain('AC-28')
  })
})
