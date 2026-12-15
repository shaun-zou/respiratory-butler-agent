/**
 * PG-26 会话管理（FR-CHAT-09 / DP-03）。
 *
 * 历史会话按 sessionId 归组：条数、起止时间、最后一条用户消息摘要。
 * 删除立即生效且不可恢复；上下文在下一轮即被剔除。
 */

export interface SessionMessageRow {
  sessionId: string
  role: string
  content: string
  createdAt: Date
  tier?: string | null
}

export interface SessionSummary {
  sessionId: string
  turns: number
  firstAt: string
  lastAt: string
  /** 最后一条用户消息（截断），无则为 null */
  lastUserText: string | null
  /** 会话内出现过的最高档位 */
  maxTier: string | null
}

const TIER_ORDER: Record<string, number> = { 'LB-1': 1, 'LB-2': 2, 'LB-3': 3, 'LB-4': 4 }

export function groupSessions(rows: readonly SessionMessageRow[]): SessionSummary[] {
  const map = new Map<string, SessionMessageRow[]>()
  for (const row of rows) {
    const list = map.get(row.sessionId) ?? []
    list.push(row)
    map.set(row.sessionId, list)
  }

  const summaries: SessionSummary[] = []
  for (const [sessionId, list] of map) {
    const sorted = [...list].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    const lastUser = [...sorted].reverse().find((m) => m.role === 'user')
    const maxTier = sorted.reduce<string | null>((acc, m) => {
      if (!m.tier) return acc
      if (!acc) return m.tier
      return (TIER_ORDER[m.tier] ?? 0) > (TIER_ORDER[acc] ?? 0) ? m.tier : acc
    }, null)
    summaries.push({
      sessionId,
      turns: sorted.length,
      firstAt: sorted[0]!.createdAt.toISOString(),
      lastAt: sorted[sorted.length - 1]!.createdAt.toISOString(),
      lastUserText: lastUser ? lastUser.content.slice(0, 40) : null,
      maxTier,
    })
  }
  return summaries.sort((a, b) => b.lastAt.localeCompare(a.lastAt))
}
