/**
 * 慢网超时与 5xx 重试（§6.5 / §9.4）。
 *
 * chat / night / sessions 必须在 12s 后中止并给降级出口，不能无限等待；
 * sessions / messages / morning 的 5xx 要给重试；handoff 不能把服务端原文（如 boom）摊给用户。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isSlowLoad, isTimeoutError } from '@/lib/ui/fetch'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

const CHAT = src('src/app/chat/page.tsx')
const NIGHT = src('src/app/night/page.tsx')
const SESSIONS = src('src/app/sessions/page.tsx')
const MESSAGES = src('src/app/messages/page.tsx')
const MORNING = src('src/app/reports/morning/page.tsx')
const HANDOFF = src('src/app/handoff/page.tsx')

describe('弱网超时判定', () => {
  it('超时阈值与文案固定，且能识别 AbortError', () => {
    expect(SLOW_LOAD_MS).toBe(12000)
    expect(SLOW_LOAD_NOTICE).toContain('重试')
    const aborted = new Error('aborted')
    aborted.name = 'AbortError'
    expect(isTimeoutError(aborted)).toBe(true)
    expect(isTimeoutError(new Error('boom'))).toBe(false)
    expect(isSlowLoad(aborted)).toBe(false)
  })
})

describe('chat / night / sessions 超时与降级出口', () => {
  it('对话页 12s 超时中止，并给「重新描述 / 转人工」降级轮次', () => {
    expect(CHAT).toContain('SLOW_LOAD_MS')
    expect(CHAT).toContain('const controller = new AbortController()')
    expect(CHAT).toContain('signal: controller.signal')
    expect(CHAT).toContain('isTimeoutError(e) ? SLOW_LOAD_NOTICE')
    expect(CHAT).toContain('clearTimeout(timer)')
    // 降级轮次沿用重新描述 / 转人工出口
    expect(CHAT).toContain('重新描述')
  })

  it('夜间页 12s 超时中止，错误态给重新描述与转人工', () => {
    expect(NIGHT).toContain('const controller = new AbortController()')
    expect(NIGHT).toContain('signal: controller.signal')
    expect(NIGHT).toContain('isTimeoutError(e) ? SLOW_LOAD_NOTICE')
    expect(NIGHT).toContain("action={{ label: '重新描述', onClick: rephrase }}")
    expect(NIGHT).toContain("secondaryAction={{ label: '转人工'")
  })

  it('会话页用 fetchJson（带超时），失败时可重试', () => {
    expect(SESSIONS).toContain("from '@/lib/ui/fetch'")
    expect(SESSIONS).toContain("fetchJson<{ sessions: SessionSummary[] }>('/api/sessions')")
    expect(SESSIONS).toContain("action={{ label: '重试'")
  })
})

describe('5xx 重试与可读错误', () => {
  it('消息中心与晨间摘要用 fetchJson，错误态给重试', () => {
    expect(MESSAGES).toContain('fetchJson<')
    expect(MESSAGES).toContain("action={{ label: '重试'")
    expect(MORNING).toContain('fetchJson<')
    expect(MORNING).toContain("action={{ label: '重试'")
  })

  it('转人工页不直接显示服务端原文，给重试与回对话', () => {
    expect(HANDOFF).not.toContain('d.error')
    expect(HANDOFF).not.toContain('setError(e instanceof Error ? e.message')
    expect(HANDOFF).toContain('这次没加载出来，可以重试，或先在对话里继续。')
    expect(HANDOFF).toMatch(/>\s*重试\s*</)
    expect(HANDOFF).toContain('回到对话')
  })
})

describe('转人工 / 复诊材料慢网 12s 超时与出口', () => {
  it('转人工页超时中止，给重试 / 回对话 / 返回首页', () => {
    expect(HANDOFF).toContain("SLOW_LOAD_MS, SLOW_LOAD_NOTICE, isSlowLoad, isTimeoutError")
    expect(HANDOFF).toContain('const controller = new AbortController()')
    expect(HANDOFF).toContain('signal: controller.signal')
    expect(HANDOFF).toContain('isSlowLoad(e) || isTimeoutError(e)')
    expect(HANDOFF).toContain('clearTimeout(timer)')
    expect(HANDOFF).toContain('返回首页')
  })

  it('复诊材料页预览与导出都接 12s 超时', () => {
    const VISIT_PACK = src('src/app/reports/visit-pack/page.tsx')
    expect(VISIT_PACK).toContain('SLOW_LOAD_MS')
    expect(VISIT_PACK).toContain('signal: controller.signal')
    expect(VISIT_PACK).toContain('isTimeoutError(e) ? SLOW_LOAD_NOTICE')
  })
})
