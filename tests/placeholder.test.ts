import { describe, expect, it } from 'vitest'
import {
  PLACEHOLDER_LEDGER,
  isPlaceholder,
  ledgerItem,
  placeholder,
  renderValue,
  valueOf,
} from '@/lib/placeholder'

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

  it('每项都有当前取值、替换条件与责任方', () => {
    for (const item of PLACEHOLDER_LEDGER) {
      expect(item.currentValue.length).toBeGreaterThan(0)
      expect(item.replaceWhen.length).toBeGreaterThan(0)
      expect(item.owner.length).toBeGreaterThan(0)
      expect(item.where.length).toBeGreaterThan(0)
    }
  })

  it('按 key 可查', () => {
    expect(ledgerItem('wait_hint_minutes')?.currentValue).toBe('3')
    expect(ledgerItem('不存在')).toBeUndefined()
  })

  it('心理援助热线不在台账里（它不展示号码，不是占位值）', () => {
    expect(ledgerItem('hotline')).toBeUndefined()
  })
})
