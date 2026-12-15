import { describe, expect, it } from 'vitest'
import { DEGRADE_KINDS, degrade, validateDegradeOutput } from '@/lib/agent/degrade'
import {
  MAX_TURNS,
  appendTurn,
  clearContext,
  containsRemoved,
  emptyContext,
  forgetRecent,
  removeTurn,
  type ContextTurn,
} from '@/lib/agent/context'

function turn(i: number): ContextTurn {
  return { id: `t-${i}`, role: i % 2 === 0 ? 'user' : 'assistant', content: `第 ${i} 轮`, at: new Date(i * 1000) }
}

describe('降级链路 · 四类（AC-21）', () => {
  it.each(DEGRADE_KINDS)('%s 降级不断供、不报错、给下一步', (kind) => {
    const out = degrade({ kind })
    const check = validateDegradeOutput(out)
    expect(check.ok).toBe(true)
    expect(check.problems).toEqual([])
    expect(out.fallback).toBe(true)
    expect(out.kind).toBe(kind)
  })

  it('LLM 与 RAG 降级建议转人工', () => {
    expect(degrade({ kind: 'LLM' }).suggestHandoff).toBe(true)
    expect(degrade({ kind: 'RAG' }).suggestHandoff).toBe(true)
    expect(degrade({ kind: 'DATA' }).suggestHandoff).toBe(false)
  })

  it('数据降级给出连接类自查动作', () => {
    const out = degrade({ kind: 'DATA' })
    expect(out.nextActions).toContain('查电源与管路')
  })

  it('降级文案不出现「出错」', () => {
    for (const kind of DEGRADE_KINDS) {
      expect(degrade({ kind }).text).not.toContain('出错')
    }
  })
})

describe('会话上下文 · 压缩', () => {
  it('未超上限不压缩', () => {
    let ctx = emptyContext()
    for (let i = 0; i < MAX_TURNS; i++) ctx = appendTurn(ctx, turn(i))
    expect(ctx.turns).toHaveLength(MAX_TURNS)
    expect(ctx.summarizedCount).toBe(0)
  })

  it('超过 20 轮自动摘要压缩', () => {
    let ctx = emptyContext()
    for (let i = 0; i < MAX_TURNS + 3; i++) ctx = appendTurn(ctx, turn(i))
    expect(ctx.turns).toHaveLength(MAX_TURNS)
    expect(ctx.summarizedCount).toBe(3)
    expect(ctx.summary).not.toBeNull()
  })

  it('压缩后保留最新轮次', () => {
    let ctx = emptyContext()
    for (let i = 0; i < MAX_TURNS + 2; i++) ctx = appendTurn(ctx, turn(i))
    expect(ctx.turns[ctx.turns.length - 1]!.id).toBe(`t-${MAX_TURNS + 1}`)
  })
})

describe('会话上下文 · 忘掉刚才说的', () => {
  it('立即剔除最近一轮', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 5; i++) ctx = appendTurn(ctx, turn(i))
    ctx = forgetRecent(ctx, 1)
    expect(ctx.turns).toHaveLength(4)
    expect(ctx.removedIds).toEqual(['t-4'])
  })

  it('剔除后不再出现在上下文中', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 5; i++) ctx = appendTurn(ctx, turn(i))
    ctx = forgetRecent(ctx, 2)
    expect(containsRemoved(ctx)).toBe(false)
  })

  it('可一次剔除多轮', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 5; i++) ctx = appendTurn(ctx, turn(i))
    ctx = forgetRecent(ctx, 3)
    expect(ctx.turns).toHaveLength(2)
  })

  it('剔除数量超过总数时清空', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 2; i++) ctx = appendTurn(ctx, turn(i))
    ctx = forgetRecent(ctx, 10)
    expect(ctx.turns).toHaveLength(0)
  })
})

describe('会话上下文 · 删除与清空', () => {
  it('按 id 删除指定轮次', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 3; i++) ctx = appendTurn(ctx, turn(i))
    ctx = removeTurn(ctx, 't-1')
    expect(ctx.turns.map((t) => t.id)).toEqual(['t-0', 't-2'])
  })

  it('删除不存在的 id 不变', () => {
    let ctx = emptyContext()
    ctx = appendTurn(ctx, turn(0))
    expect(removeTurn(ctx, 'nope').turns).toHaveLength(1)
  })

  it('清空后不可恢复且记录被移除 id', () => {
    let ctx = emptyContext()
    for (let i = 0; i < 3; i++) ctx = appendTurn(ctx, turn(i))
    ctx = clearContext(ctx)
    expect(ctx.turns).toHaveLength(0)
    expect(ctx.removedIds).toHaveLength(3)
    expect(ctx.summary).toBeNull()
  })
})
