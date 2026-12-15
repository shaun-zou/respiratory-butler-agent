/**
 * UI-1 设计令牌（规范 §7.1/§7.2）。
 *
 * 约束：字号全部 rem（支持 1.5 倍字号）、禁用 text-slate-400、对比度阈值不降。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COLOR_PAIRS, FORBIDDEN_TEXT_CLASSES, contrastRatio } from '@/lib/acceptance/a11y'

const css = readFileSync(join(process.cwd(), 'src/app/globals.css'), 'utf8')

describe('globals.css · @theme 令牌', () => {
  it('声明了颜色、字号、间距、圆角与阴影令牌', () => {
    for (const token of [
      '--color-canvas',
      '--color-surface',
      '--color-line',
      '--color-ink-900',
      '--color-ink-600',
      '--color-brand-700',
      '--color-good-700',
      '--color-watch-700',
      '--color-action-700',
      '--color-night-bg',
      '--color-night-text',
      '--text-display',
      '--text-meta',
      '--text-night',
      '--spacing-touch',
      '--spacing-topbar',
      '--radius-card',
      '--radius-control',
      '--shadow-card',
    ]) {
      expect(css, `缺少令牌 ${token}`).toContain(token)
    }
  })

  it('字号令牌全部用 rem，不写死 px', () => {
    const textTokens = [
      ...css.matchAll(/--text-(?:display|title|heading|body|body-sm|meta|night):\s*([^;]+);/g),
    ].map((m) => m[1]?.trim() ?? '')
    expect(textTokens.length).toBeGreaterThanOrEqual(7)
    for (const value of textTokens) {
      expect(value.endsWith('rem'), `字号 ${value} 必须用 rem`).toBe(true)
    }
    expect(css).not.toMatch(/font-size:\s*\d+px/)
  })

  it('间距与触控令牌满足 48pt 顶栏 / 44pt 触控', () => {
    expect(css).toContain('--spacing-topbar: 3rem')
    expect(css).toContain('--spacing-touch: 2.75rem')
    expect(css).toContain('--spacing-input: 3.5rem')
  })

  it('关闭动效遵循 prefers-reduced-motion', () => {
    expect(css).toContain('prefers-reduced-motion: reduce')
  })
})

describe('对比度令牌（AC-20）', () => {
  it('所有前景/背景对 ≥4.5:1', () => {
    for (const pair of COLOR_PAIRS) {
      expect(contrastRatio(pair.fg, pair.bg), `${pair.name} 不达标`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('低对比度 slate 类名被列入禁用清单', () => {
    expect([...FORBIDDEN_TEXT_CLASSES]).toEqual(['text-slate-400', 'text-slate-300'])
  })
})
