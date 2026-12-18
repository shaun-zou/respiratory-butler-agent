/**
 * 弱网与慢加载兜底（UI-7，§6.5/§9.3）。
 *
 * 页面统一用 fetchJson：超过 SLOW_LOAD_MS 未返回即中止并抛 SlowLoadError，
 * 由页面换「这次没加载出来 + 重试」而不是一直转圈。阈值只影响界面，不影响判定。
 */

export const SLOW_LOAD_MS = 12000

export class SlowLoadError extends Error {
  constructor(public readonly timeoutMs: number = SLOW_LOAD_MS) {
    super(`加载超过 ${timeoutMs}ms，已按弱网处理`)
    this.name = 'SlowLoadError'
  }
}

export class HttpError extends Error {
  constructor(public readonly status: number) {
    super(`请求失败：${status}`)
    this.name = 'HttpError'
  }
}

export async function fetchJson<T>(
  input: string,
  init?: RequestInit,
  timeoutMs: number = SLOW_LOAD_MS,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(input, { ...init, signal: controller.signal })
    const data = (await res.json()) as T
    if (!res.ok) throw new HttpError(res.status)
    return data
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new SlowLoadError(timeoutMs)
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export function isSlowLoad(error: unknown): error is SlowLoadError {
  return error instanceof SlowLoadError
}

/** 统一弱网/超时文案：必须带下一步，不能无限等待 */
export const SLOW_LOAD_NOTICE = '网络有点慢，已停止等待。可以重试，或直接转人工。'

/** 请求被 AbortController 超时中止 */
export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}
