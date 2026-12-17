/**
 * 转人工页对话原文（AC-15 / T3-6）。
 *
 * 只读取已落库的 contextSummary.recentMessages（由 buildHandoffContext 生成），
 * 缺记录时返回空数组，由页面明确显示「无对话记录」，不做补写或推断。
 * 只暴露角色、原文与时间，档位、命中规则、情绪标记等内部字段不进入展示层。
 */

import { MAX_RECENT_MESSAGES } from '@/lib/handoff/context'

export type TranscriptRole = 'user' | 'assistant'

export interface TranscriptLine {
  role: TranscriptRole
  content: string
  /** ISO 时间；缺失或非法时为 null，页面只显示角色与原文 */
  at: string | null
}

/** 展示上限与交接上下文一致：10 条 = 5 轮 */
export const TRANSCRIPT_MAX_LINES = MAX_RECENT_MESSAGES
export const TRANSCRIPT_MAX_ROUNDS = MAX_RECENT_MESSAGES / 2

/** 从工单 contextSummary 提取可展示的对话原文（按时间正序，取最近 10 条） */
export function recentTranscript(summary: Record<string, unknown>): TranscriptLine[] {
  const raw = summary.recentMessages
  if (!Array.isArray(raw)) return []
  const lines: TranscriptLine[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue
    const row = item as { role?: unknown; content?: unknown; at?: unknown }
    // 只认用户与助手两条轨道，其余（系统、坐席内部）一律不展示
    if (row.role !== 'user' && row.role !== 'assistant') continue
    if (typeof row.content !== 'string' || row.content.trim().length === 0) continue
    lines.push({
      role: row.role,
      content: row.content,
      at: typeof row.at === 'string' && row.at.length > 0 ? row.at : null,
    })
  }
  return lines.slice(-TRANSCRIPT_MAX_LINES)
}

/** 摘要横幅用的轮数：按用户+助手一组向上取整，避免把 10 条说成 10 轮 */
export function transcriptRounds(lines: readonly TranscriptLine[]): number {
  return Math.ceil(lines.length / 2)
}
