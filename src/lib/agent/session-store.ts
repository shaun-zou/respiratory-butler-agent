/**
 * 对话会话的进程内状态（上下文、档位、澄清轮次）。
 *
 * 单独成模块是为了让「会话管理」删除会话时能同时清掉内存上下文，
 * 保证下一轮立即剔除（FR-CHAT-09）。
 */

import { emptyChatSession, type ChatSessionState } from '@/lib/agent/chat-turn'

const sessions = new Map<string, ChatSessionState>()

export function getChatSession(sessionId: string): ChatSessionState {
  return sessions.get(sessionId) ?? emptyChatSession()
}

export function setChatSession(sessionId: string, state: ChatSessionState): void {
  sessions.set(sessionId, state)
}

export function resetChatSession(sessionId: string): void {
  sessions.delete(sessionId)
}

export function resetAllChatSessions(): void {
  sessions.clear()
}
