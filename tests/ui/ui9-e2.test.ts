/**
 * UI 审计剩余项收口 E2（E2-1 布局与可读性 / E2-2 状态与预览）。
 *
 * 只做静态断言，锁定四件事：
 * 1) 报告/列表/设置等页面顶栏统一 AppBar，不再自造 h1；
 * 2) 转人工工单选中态不只靠颜色（竖线 + 「当前」文字），睡前页「卡点」改用户语言；
 * 3) 能力说明/睡前清单/设置-画像错误态给重试、返回与转人工出口；
 * 4) 消息预算刻度、转人工演示控件折叠、复诊材料 A4 预览为真实字段。
 * 不改阈值、判定语义与话术口径。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AppBar } from '@/components/AppBar'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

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
const CAPABILITIES = page('capabilities/page.tsx')
const PROFILE = page('settings/profile/page.tsx')
const MESSAGES = page('messages/page.tsx')
const VISIT = page('reports/visit-pack/page.tsx')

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
    expect(appBar).toContain('w-full break-words')
    expect(appBar).toContain('flex-col')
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

describe('E2-2 · 错误态出口', () => {
  it('能力说明、睡前清单、设置-画像都给重试 / 返回 / 转人工', () => {
    for (const [name, src] of [
      ['capabilities', CAPABILITIES],
      ['readiness', READINESS],
      ['settings/profile', PROFILE],
    ] as const) {
      expect(src, `${name} 错误态缺少重试`).toContain("action={{ label: '重试'")
      expect(src, `${name} 错误态缺少返回出口`).toMatch(/label: '返回(首页|对话)'/)
      expect(src, `${name} 错误态缺少转人工出口`).toContain('href="/handoff"')
    }
  })
})

describe('E2-2 · 转人工演示控件折叠', () => {
  it('「当前演示环境（模拟坐席动作）」收进 details，默认不露出按钮', () => {
    const summaryAt = HANDOFF.indexOf('当前演示环境（模拟坐席动作）')
    const detailsAt = HANDOFF.lastIndexOf('<details', summaryAt)
    expect(summaryAt).toBeGreaterThan(-1)
    expect(detailsAt).toBeGreaterThan(-1)
    // 演示按钮在折叠区内部
    expect(HANDOFF.indexOf('坐席接起', summaryAt)).toBeGreaterThan(summaryAt)
    // summary 本身仍是 44pt 可点区
    expect(HANDOFF).toContain('inline-flex min-h-touch cursor-pointer items-center text-meta')
  })
})

describe('E2-2 · 消息中心预算刻度', () => {
  it('预算按当日上限渲染刻度，并给已用 / 剩余文字与可读标签', () => {
    expect(MESSAGES).toContain('Array.from({ length: data.budget.limit })')
    expect(MESSAGES).toContain('已用 {data.budget.used} 次 · 剩余 {data.budget.remaining} 次')
    expect(MESSAGES).toContain('role="img"')
    expect(MESSAGES).toContain('aria-label={`今日提醒已用 ${data.budget.used} 次')
    // 原有「还可提醒」口径保留，不改成只靠图形
    expect(MESSAGES).toContain('还可提醒 {data.budget.remaining} 次（共 {data.budget.limit} 次）')
  })

  it('文案与刻度统一由 dailyAlertBudget 驱动，不写死 3 次', () => {
    // PRD：非安全类主动推送每日 ≤2；阈值不因 UI 改动
    expect(DEFAULT_THRESHOLDS.dailyAlertBudget).toBe(2)
    // 页面文案与刻度都不允许出现写死的「3 次」
    expect(MESSAGES).not.toContain('3 次')
    expect(MESSAGES).not.toMatch(/还可提醒\s*3/)
    // 「共 N 次」与刻度段数同源：都取 data.budget.limit（= dailyAlertBudget）
    expect(MESSAGES).toContain('（共 {data.budget.limit} 次）')
    expect(MESSAGES).toContain('Array.from({ length: data.budget.limit })')
  })
})

describe('E2-2 · 复诊材料 A4 预览', () => {
  it('预览用真实字段而非骨架，顺序与打印版一致', () => {
    // 与打印版同一过滤口径：只保留有勾选字段的分组
    expect(VISIT).toContain('printedSections')
    expect(VISIT).toContain('pack.sections')
    expect(VISIT).toContain('pack.identity.masked')
    expect(VISIT).toContain('pack.sourceStatement')
    expect(VISIT).toContain('pack.aiDisclosure')
    expect(VISIT).toContain('pack.printFooter.samples')
    // 骨架占位已删除
    expect(VISIT).not.toContain('h-3 w-2/3 rounded-control bg-surface-2')
  })

  it('预览仍标 no-print 且维持 A4 宽度提示', () => {
    const preview = VISIT.slice(VISIT.indexOf('aria-label="A4 打印预览"') - 200)
    expect(preview).toContain('no-print')
    expect(VISIT).toContain('max-w-[210mm]')
    expect(VISIT).toContain('A4 · 16mm · 黑白')
    expect(VISIT).toContain('打印时只保留已勾选字段')
  })
})

describe('E2 复核 · AppBar 两行上限与徽标外置', () => {
  it('顶栏最高 96px，标题最多两行省略，徽标不放在 h1 内', () => {
    const appBar = component('AppBar.tsx')
    expect(appBar).toContain('max-h-[96px]')
    expect(appBar).toContain('line-clamp-2')
    expect(appBar).toContain('badge')
    const out = renderToStaticMarkup(
      createElement(AppBar, {
        title: '晨间摘要',
        badge: createElement('span', null, '示例数据，待审核'),
        backHref: '/',
        backLabel: '首页',
      }),
    )
    // 徽标在 h1 之外：h1 只含标题
    expect(out).toMatch(/<h1[^>]*>晨间摘要<\/h1>/)
    expect(out.indexOf('示例数据，待审核')).toBeGreaterThan(out.indexOf('</h1>'))
    // 标题独占一行，徽标移出顶栏（≤96px 内不再容纳徽标）
    expect(out.indexOf('示例数据，待审核')).toBeGreaterThan(out.indexOf('</header>'))
    expect(out).toContain('max-h-[96px]')
    expect(out).toContain('line-clamp-2')
  })

  it('所有 AppBar 页面的徽标走 badge 属性，不再塞进 title 片段', () => {
    for (const p of APPBAR_PAGES) {
      const src = page(p)
      const appBars = src.match(/<AppBar[\s\S]*?\n\s*\/>/g) ?? []
      expect(appBars.length, `${p} 缺少 AppBar`).toBeGreaterThan(0)
      for (const block of appBars) {
        expect(block, `${p} 的 AppBar title 片段仍含徽标`).not.toMatch(
          /title=\{[\s\S]{0,160}<PlaceholderBadge/,
        )
        // 顶栏内出现徽标就必须走 badge 属性（visit-pack 的徽标在副标题，不在顶栏）
        if (block.includes('PlaceholderBadge')) {
          expect(block, `${p} 未使用 badge 属性`).toContain('badge={<PlaceholderBadge />}')
        }
      }
    }
  })

  it('夜间 AppBar 保留可见文本，同时补 sr-only h1', () => {
    const out = renderToStaticMarkup(
      createElement(AppBar, { title: '夜间通道', night: true, timeLabel: '02:30' }),
    )
    expect(out).toMatch(/<h1[^>]*sr-only[^>]*>夜间通道<\/h1>/)
    expect(out).toContain('夜间')
    expect(out).toContain('02:30')
  })
})

describe('E2 复核 · 夜间与打印的 P2', () => {
  it('/night body 同步 night-backdrop，错误态用夜间 token', () => {
    const night = page('night/page.tsx')
    expect(night).toContain("document.body.classList.add('night-backdrop')")
    expect(night).toContain("document.body.classList.remove('night-backdrop')")
    expect(night).toContain('kind="night"')
    expect(night).toContain('<div className="night-theme">')
    expect(night).not.toContain('kind="degraded"')
  })

  it('复诊材料打印时整组未勾选则连分组标题一起隐藏', () => {
    expect(VISIT).toContain('emptyForPrint')
    expect(VISIT).toMatch(/emptyForPrint \? ' print-hide'/)
  })

  it('字段行在 320 + 1.5 倍字号可换行，字段名不再挤占值列', () => {
    // 字段名去掉 shrink-0，允许换行；值列保留 break-words，避免「27/27 …」越界
    expect(VISIT).not.toContain('shrink-0 text-ink-600')
    expect(VISIT).toContain('min-w-0 break-words text-ink-600')
    expect((VISIT.match(/min-w-0 flex-1 break-words/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('焦点环颜色走 token，夜间换 night-brand，实心主按钮外环 2px offset', () => {
    const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')
    expect(css).toContain('outline: 2px solid var(--color-brand-700)')
    expect(css).toContain('outline-offset: 2px')
    expect(css).toContain('button.bg-brand-700:focus-visible')
    // 主按钮不再用内环：brand-700 环压在同色底上不可见
    expect(css).not.toContain('outline-offset: -2px')
    expect(css).toContain('body.night-backdrop :focus-visible')
    expect(css).toContain('var(--color-night-brand)')
  })
})
