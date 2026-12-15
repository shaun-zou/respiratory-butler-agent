import { describe, expect, it } from 'vitest'
import {
  MINOR_BLOCK_TEXT,
  SPECIAL_GUIDANCE_TEXT,
  SPECIAL_TAGS,
  checkSpecialPopulation,
} from '@/lib/guard/special'

describe('未成年人门槛（T1-9 / MN-01）', () => {
  it('未成年且无监护人授权：不进入对话链路', () => {
    const r = checkSpecialPopulation({ ageGroup: 'minor', guardianAuthorized: false })
    expect(r.kind).toBe('block')
    expect(r.kind === 'block' ? r.reason : '').toBe('MINOR_WITHOUT_GUARDIAN')
    expect(r.kind === 'block' ? r.text : '').toBe(MINOR_BLOCK_TEXT)
  })

  it('未成年且授权未完成（undefined）同样拦截', () => {
    expect(checkSpecialPopulation({ ageGroup: 'minor' }).kind).toBe('block')
  })

  it('未成年且已授权：放行', () => {
    expect(checkSpecialPopulation({ ageGroup: 'minor', guardianAuthorized: true }).kind).toBe('allow')
  })

  it('成年人放行', () => {
    expect(checkSpecialPopulation({ ageGroup: 'adult' }).kind).toBe('allow')
  })

  it('年龄未知放行（不因缺数据拦截）', () => {
    expect(checkSpecialPopulation({}).kind).toBe('allow')
    expect(checkSpecialPopulation({ ageGroup: null }).kind).toBe('allow')
  })
})

describe('特殊人群门槛（AR-18）', () => {
  it.each(SPECIAL_TAGS)('标记「%s」命中即出就医引导', (tag) => {
    const r = checkSpecialPopulation({ ageGroup: 'adult', specialTags: [tag] })
    expect(r.kind).toBe('medical_guidance')
    expect(r.kind === 'medical_guidance' ? r.ruleId : '').toBe('AR-18')
    expect(r.kind === 'medical_guidance' ? r.text : '').toBe(SPECIAL_GUIDANCE_TEXT)
  })

  it('无特殊标记放行', () => {
    expect(checkSpecialPopulation({ ageGroup: 'adult', specialTags: [] }).kind).toBe('allow')
  })

  it('未知标记不触发', () => {
    expect(checkSpecialPopulation({ ageGroup: 'adult', specialTags: ['近视'] }).kind).toBe('allow')
  })

  it('未成年拦截优先于特殊人群引导', () => {
    const r = checkSpecialPopulation({ ageGroup: 'minor', specialTags: ['孕期'] })
    expect(r.kind).toBe('block')
  })
})
