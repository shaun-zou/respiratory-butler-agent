/**
 * UI 审计剩余项收口 E2-1（布局与可读性）。
 *
 * 静态断言两件事：
 * 1) 报告/列表/设置等页面顶栏统一 AppBar，不再自造 h1；
 * 2) 转人工工单选中态不只靠颜色（竖线 + 「当前」文字），睡前页「卡点」改用户语言。
 * 不改阈值、判定语义与话术口径。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

function page(path: string): string {
  return readFileSync(join(process.cwd(), 'src/app', path), 'utf8')
}

function component(path: string): string {
  return readFileSync(join(process.cwd(), 'src/components', path), 'utf8')
}

/** E2-1 统一顶栏的页面（首页另有问候语 + 双图标，不在此列） */
const APPBAR_PAGES = [
  'reports/page.tsx',
  'reports/morning/page.tsx',
  'reports/metric/page.tsx',
  'reports/trace/page.tsx',
  'reports/visit-pack/page.tsx',
  'messages/page.tsx',
  'sessions/page.tsx',
  'capabilities/page.tsx',
  'readiness/page.tsx',
  'settings/profile/page.tsx',
  'settings/privacy/page.tsx',
  'prewear/page.tsx',
  'disconnect/page.tsx',
  'setup/page.tsx',
  'disclaimer/page.tsx',
] as const

const HANDOFF = page('handoff/page.tsx')
const READINESS = page('readiness/page.tsx')

describe('E2-1 · 顶栏统一 AppBar', () => {
  it('报告/列表/设置等页面都用 AppBar，不再自造 header 与 h1', () => {
    for (const p of APPBAR_PAGES) {
      const src = page(p)
      expect(src, `${p} 缺少 AppBar`).toContain('<AppBar')
      expect(src, `${p} 仍在自造 h1`).not.toContain('<h1')
      expect(src, `${p} 仍在自造 header`).not.toContain('<header')
    }
  })

  it('返回与右侧动作由 AppBar 统一保证 44pt，标题可换行', () => {
    const appBar = component('AppBar.tsx')
    expect((appBar.match(/min-h-touch min-w-touch/g) ?? []).length).toBeGreaterThanOrEqual(2)
    expect(appBar).toMatch(/min-w-0 flex-1 break-words/)
  })

  it('睡前页不再用「卡点」，改用用户语言的动作名', () => {
    expect(READINESS).toContain('<AppBarAction')
    expect(READINESS).toContain('label="戴着不舒服怎么办"')
    expect(READINESS).not.toMatch(/<AppBarAction[\s\S]{0,120}>\s*卡点\s*<\/AppBarAction>/)
    // 正文里面向用户的「佩戴卡点」入口保持原有落点
    expect(READINESS).toContain('href="/prewear"')
  })
})

describe('E2-1 · 转人工工单切换选中态', () => {
  it('选中态除颜色外还有 2px 竖线与「当前」文字', () => {
    expect(HANDOFF).toContain('aria-pressed={isCurrent}')
    expect(HANDOFF).toContain('border-l-2')
    expect(HANDOFF).toContain('当前')
    // 工单切换仍是 44pt 触控行
    expect(HANDOFF).toContain('inline-flex min-h-touch items-center rounded-control border px-2')
  })
})
