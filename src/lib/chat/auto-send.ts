/**
 * 对话页 `?q=` 自动发送去重（FR-CHAT-01）。
 *
 * React StrictMode 会在开发环境重复执行 mount effect，若直接 `send(initial)`
 * 会产生两条用户消息和两次请求。这里用同一个 key 只放行一次：
 * 只影响「自动发送」入口，不改变 `/api/chat` 的 requestId 幂等语义。
 */

export interface AutoSendGate {
  lastKey: string | null
}

export function createAutoSendGate(): AutoSendGate {
  return { lastKey: null }
}

/** 返回 true 表示首次自动发送；同一个 key 再次调用返回 false */
export function shouldAutoSend(gate: AutoSendGate, key: string): boolean {
  if (gate.lastKey === key) return false
  gate.lastKey = key
  return true
}
