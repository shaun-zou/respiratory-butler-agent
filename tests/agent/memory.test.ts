import { describe, expect, it } from 'vitest'
import {
  assembleMemory,
  assertNoSensitive,
  canReadSensitive,
  type MemoryItem,
} from '@/lib/agent/memory'
import type { MemoryLayer } from '@/lib/types'

function item(layer: MemoryLayer, content: string, at = '2026-06-15T00:00:00Z'): MemoryItem {
  return { layer, content, at: new Date(at) }
}

describe('assembleMemory · 装配顺序', () => {
  it('事实 > 结论 > 偏好 > 原话', () => {
    const r = assembleMemory([
      item('MB-0', '原话'),
      item('MB-2', '偏好'),
      item('MB-1', '结论'),
      item('MB-3', '事实'),
    ])
    expect(r.text.split('\n').map((l) => l.split(' ')[0])).toEqual(['[MB-3]', '[MB-1]', '[MB-2]', '[MB-0]'])
  })

  it('同层按时间升序', () => {
    const r = assembleMemory([
      item('MB-3', '后', '2026-06-16T00:00:00Z'),
      item('MB-3', '先', '2026-06-15T00:00:00Z'),
    ])
    expect(r.text).toBe('[MB-3] 先\n[MB-3] 后')
  })

  it('layers 去重', () => {
    const r = assembleMemory([item('MB-3', 'a'), item('MB-3', 'b'), item('MB-0', 'c')])
    expect(r.layers).toEqual(['MB-3', 'MB-0'])
  })

  it('空输入返回空文本', () => {
    const r = assembleMemory([])
    expect(r.text).toBe('')
    expect(r.layers).toEqual([])
    expect(r.excludedSensitive).toBe(0)
  })

  it('不修改入参数组', () => {
    const items = [item('MB-0', '原话'), item('MB-3', '事实')]
    assembleMemory(items)
    expect(items.map((i) => i.layer)).toEqual(['MB-0', 'MB-3'])
  })
})

describe('assembleMemory · MB-4 敏感记忆', () => {
  const withSensitive = [item('MB-3', '事实'), item('MB-4', '用户自述心理危机'), item('MB-0', '原话')]

  it('默认排除敏感层', () => {
    const r = assembleMemory(withSensitive)
    expect(r.layers).not.toContain('MB-4')
    expect(r.text).not.toContain('心理危机')
    expect(r.excludedSensitive).toBe(1)
  })

  it('显式包含时才带入（仅风控/人工可用）', () => {
    const r = assembleMemory(withSensitive, { includeSensitive: true })
    expect(r.layers).toContain('MB-4')
    expect(r.excludedSensitive).toBe(0)
  })

  it('多条敏感记忆全部计数', () => {
    const r = assembleMemory([item('MB-4', 'a'), item('MB-4', 'b'), item('MB-3', 'c')])
    expect(r.excludedSensitive).toBe(2)
  })

  it('模型侧硬约束：装配结果含敏感层即抛错', () => {
    const r = assembleMemory(withSensitive, { includeSensitive: true })
    expect(() => assertNoSensitive(r)).toThrow()
  })

  it('默认装配结果可通过校验', () => {
    expect(() => assertNoSensitive(assembleMemory(withSensitive))).not.toThrow()
  })
})

describe('canReadSensitive · 读取权限', () => {
  it('模型与坐席不可读', () => {
    expect(canReadSensitive('model')).toBe(false)
    expect(canReadSensitive('agent')).toBe(false)
  })

  it('风控与人工可读', () => {
    expect(canReadSensitive('risk_control')).toBe(true)
    expect(canReadSensitive('human')).toBe(true)
  })
})
