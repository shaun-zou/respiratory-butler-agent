/**
 * 44pt 触控区（AC-20 / 设计规范 §8.2）。
 *
 * 按交互审计清单：按钮、卡片、开关、返回、更多菜单等可点击元素统一 ≥44pt；
 * 静态门禁逐个元素检查，不再只看「文件里出现过 min-h-touch」。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkA11y, MIN_TOUCH_PT } from '@/lib/acceptance/a11y'

function src(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8')
}

/** 审计清单里 15 个页面的顶栏/返回/更多等入口 */
const PAGES = [
  'src/app/page.tsx',
  'src/app/chat/page.tsx',
  'src/app/night/page.tsx',
  'src/app/handoff/page.tsx',
  'src/app/setup/page.tsx',
  'src/app/readiness/page.tsx',
  'src/app/prewear/page.tsx',
  'src/app/using/page.tsx',
  'src/app/capabilities/page.tsx',
  'src/app/sessions/page.tsx',
  'src/app/messages/page.tsx',
  'src/app/settings/profile/page.tsx',
  'src/app/settings/privacy/page.tsx',
  'src/app/reports/page.tsx',
  'src/app/reports/morning/page.tsx',
  'src/app/reports/metric/page.tsx',
  'src/app/reports/trace/page.tsx',
  'src/app/reports/visit-pack/page.tsx',
  'src/app/disclaimer/page.tsx',
  'src/app/disconnect/page.tsx',
] as const

describe('44pt 触控区', () => {
  it('静态门禁：所有可点击元素都声明 min-h-touch', () => {
    const result = checkA11y()
    expect(MIN_TOUCH_PT).toBe(44)
    expect(result.touchTargetOk).toBe(true)
    expect(result.problems.filter((p) => p.includes('min-h-touch'))).toHaveLength(0)
  })

  it('页面顶栏的返回 / 首页 / 对话等文本链接都补到 44pt', () => {
    for (const page of PAGES) {
      const text = src(page)
      for (const match of text.match(/<Link[\s\S]*?>/g) ?? []) {
        if (match.includes('min-h-touch')) continue
        // 允许动态 class 表达式，交由上面的逐元素门禁判定
        expect(match, `${page} 有未补 44pt 的 Link`).toMatch(/className=\{/)
      }
    }
    // E2-1：顶栏统一走 AppBar，返回与右侧动作由组件声明 44×44，页面不再自造顶栏链接
    const appBarPages = PAGES.filter((p) => src(p).includes('<AppBar'))
    expect(appBarPages.length).toBeGreaterThanOrEqual(12)
    const appBar = src('src/components/AppBar.tsx')
    expect((appBar.match(/min-h-touch min-w-touch/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('小尺寸筛选按钮与折叠标题不再是 28pt 高', () => {
    // 断网纠错页的日期筛选
    expect(src('src/app/disconnect/page.tsx')).toContain('inline-flex min-h-touch items-center rounded-control border px-2 text-meta')
    // 转人工页的工单切换与「查看已带过去的信息」
    expect(src('src/app/handoff/page.tsx')).toContain('inline-flex min-h-touch items-center rounded-control border px-2')
    expect(src('src/app/handoff/page.tsx')).toContain('inline-flex min-h-touch cursor-pointer items-center')
    // 报告页顶栏走 AppBar，动作仍为 44pt；晨间指标卡整块可点
    expect(src('src/app/reports/page.tsx')).toContain('<AppBar')
    expect(src('src/app/reports/page.tsx')).toContain('<AppBarAction')
    expect(src('src/app/reports/morning/page.tsx')).toContain('flex min-h-touch flex-col justify-center')
  })

  it('复诊材料 42 个字段勾选框：整行 label 作为 44pt 可点区', () => {
    const page = src('src/app/reports/visit-pack/page.tsx')
    // 每行 label 包住 checkbox + 字段名 + 值，行高 ≥44pt
    expect(page).toContain('flex min-h-touch cursor-pointer flex-wrap items-start')
    expect(page).toContain('aria-label={`勾选 ${row.label}`}')
    // 视觉小方块仍在 label 内（不靠放大方块，而是整行可点）
    const labelAt = page.indexOf('flex min-h-touch cursor-pointer flex-wrap items-start')
    const checkboxAt = page.indexOf('type="checkbox"')
    expect(labelAt).toBeGreaterThan(-1)
    expect(checkboxAt).toBeGreaterThan(labelAt)
    // 打印态归还正常行高，避免 44pt 把材料撑到多页
    const css = src('src/app/globals.css')
    expect(css).toContain('label {')
    expect(css).toContain('min-height: 0 !important')
  })

  it('资料页「修改 / 回滚」按钮宽度补到 44pt', () => {
    const profile = src('src/app/settings/profile/page.tsx')
    // 两个按钮都声明了 min-h-touch + min-w-touch（宽度不再只有 42px）
    const withWidth = profile.match(/min-h-touch min-w-touch rounded-control border border-line-strong px-2 text-meta/g) ?? []
    expect(withWidth).toHaveLength(2)
  })

  it('回电输入与下拉高度补到 44pt', () => {
    const handoff = src('src/app/handoff/page.tsx')
    expect(handoff).toContain('inputMode="tel"')
    expect(handoff).toContain('min-h-touch min-w-0 flex-1 rounded-control border border-line-strong px-2 text-sm')
    expect(handoff).toContain('aria-label="回电时段"')
    expect(handoff).toContain('min-h-touch rounded-control border border-line-strong px-2 text-sm')
  })

  it('隐私删除确认勾选框：整行 label 可点', () => {
    const privacy = src('src/app/settings/privacy/page.tsx')
    const labelAt = privacy.indexOf('mt-2 flex min-h-touch items-start gap-2')
    const checkboxAt = privacy.indexOf('type="checkbox"', labelAt)
    expect(labelAt).toBeGreaterThan(-1)
    expect(checkboxAt).toBeGreaterThan(labelAt)
  })
})
