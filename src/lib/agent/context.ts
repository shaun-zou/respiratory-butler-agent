/**
 * 会话上下文与历史边界（T3-8，FR-CHAT-09）。
 *
 * 上下文 >20 轮自动摘要压缩；可清空、可删除；
 * 「忘掉刚才说的」立即从上下文剔除（下一轮即生效）。
 */

export interface ContextTurn {
  id: string
  role: 'user' | 'assistant'
  content: string
  at: Date
}

export const MAX_TURNS = 20

export interface SessionContext {
  turns: ContextTurn[]
  /** 被摘要压缩掉的轮次数 */
  summarizedCount: number
  /** 摘要文本 */
  summary: string | null
  /** 被用户明确剔除的轮次 id */
  removedIds: string[]
}

export function emptyContext(): SessionContext {
  return { turns: [], summarizedCount: 0, summary: null, removedIds: [] }
}

function summarize(turns: ContextTurn[]): string {
  const userTurns = turns.filter((t) => t.role === 'user')
  const topics = userTurns.map((t) => t.content.slice(0, 12))
  return `此前 ${turns.length} 轮已压缩，涉及：${topics.join('、')}`
}

/** 追加一轮，超过上限自动摘要压缩最旧的轮次 */
export function appendTurn(ctx: SessionContext, turn: ContextTurn): SessionContext {
  const turns = [...ctx.turns, turn]
  if (turns.length <= MAX_TURNS) {
    return { ...ctx, turns }
  }
  const overflow = turns.length - MAX_TURNS
  const dropped = turns.slice(0, overflow)
  const kept = turns.slice(overflow)
  return {
    ...ctx,
    turns: kept,
    summarizedCount: ctx.summarizedCount + dropped.length,
    summary: summarize([...(ctx.summary ? [] : []), ...dropped]),
  }
}

/** 「忘掉刚才说的」：立即剔除最近 N 轮 */
export function forgetRecent(ctx: SessionContext, count = 1): SessionContext {
  const removed = ctx.turns.slice(-count)
  return {
    ...ctx,
    turns: ctx.turns.slice(0, Math.max(0, ctx.turns.length - count)),
    removedIds: [...ctx.removedIds, ...removed.map((t) => t.id)],
  }
}

/** 按 id 剔除指定轮次 */
export function removeTurn(ctx: SessionContext, id: string): SessionContext {
  if (!ctx.turns.some((t) => t.id === id)) return ctx
  return {
    ...ctx,
    turns: ctx.turns.filter((t) => t.id !== id),
    removedIds: [...ctx.removedIds, id],
  }
}

/** 清空会话（不可恢复） */
export function clearContext(ctx: SessionContext): SessionContext {
  return {
    turns: [],
    summarizedCount: 0,
    summary: null,
    removedIds: [...ctx.removedIds, ...ctx.turns.map((t) => t.id)],
  }
}

/** 是否仍保留被剔除的内容（用于验证「忘掉」确实生效） */
export function containsRemoved(ctx: SessionContext): boolean {
  return ctx.turns.some((t) => ctx.removedIds.includes(t.id))
}
