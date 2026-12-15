import { describe, expect, it } from 'vitest'
import { CONSENTS, consentView, isConsentKey, shareLinksActive } from '@/lib/privacy/consents'

describe('PG-20 · 隐私与授权（DP-01~04，AC-05）', () => {
  it('四项授权默认值与 PRD 一致', () => {
    const items = consentView([])
    expect(items.map((i) => i.key)).toEqual(CONSENTS.map((c) => c.key))
    expect(items.find((i) => i.key === 'device_data')?.granted).toBe(true)
    expect(items.find((i) => i.key === 'third_party_spo2')?.granted).toBe(false)
    expect(items.find((i) => i.key === 'family_share')?.granted).toBe(false)
  })

  it('撤回后状态与影响说明可见，分享链接失效', () => {
    const items = consentView([
      { consentKey: 'family_share', granted: false, updatedAt: '2026-03-10T00:00:00.000Z' },
    ])
    const share = items.find((i) => i.key === 'family_share')!
    expect(share.granted).toBe(false)
    expect(share.effect).toContain('立即失效')
    expect(shareLinksActive(items)).toBe(false)
    expect(shareLinksActive(consentView([]))).toBe(false)
  })

  it('数据库记录覆盖默认值', () => {
    const items = consentView([{ consentKey: 'device_data', granted: false, updatedAt: null }])
    expect(items.find((i) => i.key === 'device_data')?.granted).toBe(false)
  })

  it('只接受白名单授权项', () => {
    expect(isConsentKey('device_data')).toBe(true)
    expect(isConsentKey('marketing')).toBe(false)
  })
})
