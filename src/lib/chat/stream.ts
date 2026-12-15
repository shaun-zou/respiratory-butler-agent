/**
 * 对话流式分片（FR-CHAT-04；D-08）。
 *
 * 只做「首段 ≤120 字」的切分与 NDJSON 编码，不改写任何话术原文。
 */

export const FIRST_CHUNK_MAX = 120

/** 按句号/问号/感叹号切首段；不改变字符，只决定断点 */
export function splitFirstChunk(text: string, max = FIRST_CHUNK_MAX): { first: string; rest: string } {
  if (text.length <= max) return { first: text, rest: '' }

  const window = text.slice(0, max)
  const cut = Math.max(
    window.lastIndexOf('。'),
    window.lastIndexOf('？'),
    window.lastIndexOf('！'),
    window.lastIndexOf('；'),
    window.lastIndexOf('\n'),
  )
  if (cut >= 0) {
    const end = cut + 1
    return { first: text.slice(0, end), rest: text.slice(end) }
  }
  return { first: window, rest: text.slice(max) }
}

export type StreamEvent =
  | { type: 'ack'; text: string; stage: 'received' }
  | { type: 'stage'; stage: 'reading_data' | 'generating' | 'timeout'; text: string }
  | { type: 'chunk'; text: string }
  | { type: 'final'; payload: Record<string, unknown>; firstTokenMs: number; stages: string[] }
  | { type: 'error'; error: string; degraded: string; retryable: boolean }

export function encodeEvent(ev: StreamEvent): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(ev)}\n`)
}

export const STAGE_TEXT: Record<'received' | 'reading_data' | 'generating' | 'timeout', string> = {
  received: '已收到 · 正在查你的数据',
  reading_data: '正在读你的数据…',
  generating: '正在生成结论…',
  timeout: '这次有点慢，已切换稳妥模板…',
}

export const STREAM_TIMEOUT_MS = 15_000
