/**
 * 报告内追问的会话上下文（BE-06；FR-RPT-08）。
 *
 * 「会话内保留上下文」需要跨请求记住三件事：
 * - 上一轮锚点（指标 / 夜晚 / 依据）：用户说「它」「这项」时可直接继承，不必重复指标名；
 * - 上一轮追问 id 与后续动作状态：新一轮开始时把上一轮未观测到动作的记录回填为 no_action；
 * - 连续未解决轮数：连续 2 轮仍未解决时给候选动作卡。
 *
 * 与 `agent/session-store` 同口径：MVP 单进程内存态，不落库；多实例部署需改为持久化（留待 M3）。
 * 不保存对话原文、症状描述或任何跨用户数据。
 */

import type { FollowupAnchor, FollowupKind } from '@/lib/reports/followup'
import type { FollowupActionValue } from '@/lib/tracking/followup-action'

export interface FollowupRound {
  followupId: string
  kind: FollowupKind
  action: FollowupActionValue
  /** 该轮结束时的连续未解决轮数；同轮重放据此冻结计数（BE-06 复核 P1-1） */
  unresolvedRounds: number
}

export interface FollowupSessionState {
  anchor: FollowupAnchor | null
  lastRound: FollowupRound | null
  /** 连续未解决轮数（命中可解释的追问即清零） */
  unresolvedRounds: number
}

const sessions = new Map<string, FollowupSessionState>()

export function emptyFollowupSession(): FollowupSessionState {
  return { anchor: null, lastRound: null, unresolvedRounds: 0 }
}

export function getFollowupSession(sessionId: string): FollowupSessionState {
  return sessions.get(sessionId) ?? emptyFollowupSession()
}

export function setFollowupSession(sessionId: string, state: FollowupSessionState): void {
  sessions.set(sessionId, state)
}

export function resetFollowupSession(sessionId: string): void {
  sessions.delete(sessionId)
}

export function resetAllFollowupSessions(): void {
  sessions.clear()
}
