/**
 * UI v2 批次 D（对话与夜间）回归。
 *
 * 只做确定性静态断言：不改阈值、不改口径、不改 guard 判定；
 * D：SA-1 在滚动区外、用户气泡浅底、输入区 56pt、夜间顶栏 night 变体与「回到对话」。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkA11y } from '@/lib/acceptance/a11y'

function source(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

const CHAT = source('chat/page.tsx')
const NIGHT = source('night/page.tsx')

describe('批次 D · 对话页', () => {
  it('SA-1 在 role="log" 滚动区外，消息滚动时仍常驻', () => {
    const sa1 = CHAT.indexOf("disclaimerText('SA-1', { short: true })")
    const log = CHAT.indexOf('aria-live="polite"')
    expect(sa1).toBeGreaterThan(-1)
    expect(log).toBeGreaterThan(sa1)
    // SA-1 只在滚动区外渲染一次
    expect(CHAT.match(/disclaimerText\('SA-1', \{ short: true \}\)/g) ?? []).toHaveLength(1)
  })

  it('用户气泡去纯黑：浅底 + 深字 + 细描边', () => {
    expect(CHAT).toContain('bg-surface-2 px-3 py-2 text-sm text-ink-900')
    expect(CHAT).not.toContain('bg-ink-900 px-3 py-2 text-sm text-white')
  })

  it('对话输入区统一 56pt', () => {
    expect(CHAT).toContain('min-h-input min-w-0 flex-1 rounded-control')
    expect(CHAT).toContain('min-h-input shrink-0 rounded-control bg-brand-700')
  })
})

describe('批次 D · 夜间页', () => {
  it('顶栏用 night 变体：只有「夜间 + 时间」，不再给会被 302 的返回', () => {
    expect(NIGHT).toContain('title="夜间通道" night timeLabel={nowLabel ?? undefined}')
    expect(NIGHT).not.toContain('backHref="/"')
    expect(NIGHT).toContain('timeLabel(new Date())')
  })

  it('页尾提供「回到对话」明确出口', () => {
    expect(NIGHT).toContain('回到对话')
    expect(NIGHT).toContain('href="/chat?night=1"')
  })

  it('夜间输入区同样 56pt，且仍用夜间 token', () => {
    expect(NIGHT).toContain('min-h-input min-w-0 flex-1 rounded-control border border-night-line')
    expect(NIGHT).toContain('min-h-input shrink-0 rounded-control bg-brand-700')
  })
})

describe('批次 D · 44pt 静态门禁兼容 56pt 输入区', () => {
  it('min-h-input（56pt）同样满足 ≥44pt 门禁', () => {
    const result = checkA11y()
    expect(result.touchTargetOk).toBe(true)
    expect(result.problems).toEqual([])
  })
})
