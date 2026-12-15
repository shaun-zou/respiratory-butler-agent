import { describe, expect, it } from 'vitest'
import { groupSessions, type SessionMessageRow } from '@/lib/chat/sessions'

function row(sessionId: string, role: string, content: string, iso: string, tier?: string): SessionMessageRow {
  return { sessionId, role, content, createdAt: new Date(iso), tier }
}

describe('PG-26 · 会话管理（FR-CHAT-09）', () => {
  it('按会话归组并按最近时间倒序', () => {
    const list = groupSessions([
      row('s1', 'user', '漏气怎么办', '2026-03-10T01:00:00Z'),
      row('s2', 'user', 'AHI 怎么看', '2026-03-11T01:00:00Z'),
      row('s1', 'assistant', '先调头带', '2026-03-10T01:01:00Z', 'LB-1'),
    ])
    expect(list.map((s) => s.sessionId)).toEqual(['s2', 's1'])
    expect(list[1]!.turns).toBe(2)
    expect(list[1]!.lastUserText).toBe('漏气怎么办')
    expect(list[1]!.maxTier).toBe('LB-1')
  })

  it('取会话内最高档位，避免展示被降级', () => {
    const list = groupSessions([
      row('s1', 'assistant', 'a', '2026-03-10T01:00:00Z', 'LB-2'),
      row('s1', 'assistant', 'b', '2026-03-10T01:01:00Z', 'LB-4'),
    ])
    expect(list[0]!.maxTier).toBe('LB-4')
  })

  it('长消息摘要截断，只有助手消息时 lastUserText 为 null', () => {
    const list = groupSessions([row('s1', 'assistant', 'x'.repeat(100), '2026-03-10T01:00:00Z')])
    expect(list[0]!.lastUserText).toBeNull()
    const long = groupSessions([row('s1', 'user', 'y'.repeat(100), '2026-03-10T01:00:00Z')])
    expect(long[0]!.lastUserText?.length).toBe(40)
  })

  it('空数据返回空列表', () => {
    expect(groupSessions([])).toEqual([])
  })
})
